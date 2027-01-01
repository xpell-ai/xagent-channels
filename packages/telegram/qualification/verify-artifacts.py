"""Verify the packed proof and the sealed SDK bytes in an external consumer."""

import argparse
import base64
import hashlib
import io
import json
from pathlib import Path
import tarfile


def sri(data):
    return "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode()


def open_package(data):
    return tarfile.open(fileobj=io.BytesIO(data), mode="r:gz")


def regular_files(archive):
    return [entry.name for entry in archive if entry.isfile()]


def read(archive, name):
    return archive.extractfile(name).read()


def installed_roots(consumer, package):
    modules = consumer / "node_modules"
    directories = [modules / package, *modules.glob(".pnpm/*/node_modules/" + package)]
    return {path.resolve() for path in directories if (path / "package.json").is_file()}


def compare_installed(consumer, package, archive):
    roots = installed_roots(consumer, package)
    assert len(roots) == 1, (package, sorted(roots))
    root = roots.pop()
    members = regular_files(archive)
    for name in members:
        relative = name.removeprefix("package/")
        assert (root / relative).read_bytes() == read(archive, name), (package, relative)
    return {"name": package, "version": json.loads((root / "package.json").read_bytes())["version"],
            "path": str(root), "matchedFiles": len(members)}


def verify(bundle, sealed, consumer):
    qualified = json.loads(Path(__file__).with_name("sealed-sdk.json").read_text())
    packed = bundle.read_bytes()
    provider = "@xpell/agent-channel-telegram"
    assert not installed_roots(consumer, "@xpell/agent-channels")
    assert not installed_roots(consumer, "@xpell/agent-channel-whatsapp")

    with open_package(packed) as candidate:
        manifest = json.loads(read(candidate, "package/package.json"))
        assert manifest["name"] == provider
        assert manifest["peerDependencies"] == {"@xpell/agent": "2.2.0", "@xpell/node": "2.2.0"}
        assert not manifest.get("dependencies")
        assert set(manifest["exports"]) == {".", "./package.json"}
        entry = manifest["exports"]["."]
        assert entry == {"types": "./dist/telegram/index.d.ts", "import": "./dist/telegram/index.js"}
        assert "workspace:" not in json.dumps(manifest)
        modules = ["outbound-markdown"] + ["telegram/" + name for name in
                   ("index", "normalize", "TelegramBotApiClient", "TelegramChannel", "TelegramError", "TelegramTypes")]
        payload = {f"package/dist/{name}.{extension}" for name in modules for extension in ("js", "d.ts")}
        assert set(regular_files(candidate)) == payload | {"package/LICENSE", "package/README.md", "package/package.json"}
        graph = [compare_installed(consumer, provider, candidate)]
        for item in qualified:
            data = (sealed / item["archive"]).read_bytes()
            assert hashlib.sha256(data).hexdigest() == item["sha256"], item["archive"]
            assert sri(data) == item["integrity"], item["archive"]
            with open_package(data) as archive:
                if item["package"] == "@xpell/agent-channels":
                    for name in payload:
                        original = read(archive, name)
                        if name.endswith(".d.ts"):
                            original = b"".join(line for line in original.splitlines(keepends=True)
                                                if not line.startswith(b"//# sourceMappingURL="))
                        assert read(candidate, name) == original, name
                else:
                    graph.append(compare_installed(consumer, item["package"], archive))
        report = {"sha256": hashlib.sha256(packed).hexdigest(), "integrity": sri(packed),
                  "legacyParityFiles": len(payload), "installed": graph}
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("telegram", type=Path)
    parser.add_argument("sealed_sdk_dir", type=Path)
    parser.add_argument("consumer", type=Path)
    args = parser.parse_args()
    verify(args.telegram, args.sealed_sdk_dir, args.consumer)
