"""Check Gate 2 tarballs, released behavior bytes and an installed consumer graph."""

import argparse
import hashlib
import json
from pathlib import Path
import runpy


HERE = Path(__file__).resolve().parent
GATE1 = HERE.parent / "packages" / "telegram" / "qualification"
helpers = runpy.run_path(str(GATE1 / "verify-artifacts.py"))
sri = helpers["sri"]
open_package = helpers["open_package"]
regular_files = helpers["regular_files"]
read = helpers["read"]
installed_roots = helpers["installed_roots"]
compare_installed = helpers["compare_installed"]

PEERS = {"@xpell/agent": "2.2.0", "@xpell/node": "2.2.0"}


def check_seal(data, record):
    assert hashlib.sha256(data).hexdigest() == record["sha256"], record
    assert sri(data) == record["integrity"], record


def audit_provider(archive, provider, original):
    deps = json.loads(read(archive, "package/package.json"))
    assert deps["peerDependencies"] == PEERS and not deps.get("dependencies")
    assert deps["exports"] == {
        ".": {"types": f"./dist/{provider}/index.d.ts", "import": f"./dist/{provider}/index.js"},
        "./package.json": "./package.json",
    }
    modules = {
        "telegram": ["index", "normalize", "TelegramBotApiClient", "TelegramChannel", "TelegramError", "TelegramTypes"],
        "whatsapp": ["index", "normalize", "WhatsAppCloudApiClient", "WhatsAppChannel", "WhatsAppError"],
    }
    paths = [f"{provider}/{name}" for name in modules[provider]] + ["outbound-markdown"]
    payload = {f"package/dist/{path}.{ext}" for path in paths for ext in ("d.ts", "js")}
    assert set(regular_files(archive)) == payload | {"package/LICENSE", "package/README.md", "package/package.json"}
    for path in payload:
        baseline = read(original, path)
        if path.endswith(".d.ts"):
            baseline = b"".join(
                line for line in baseline.splitlines(keepends=True)
                if not line.startswith(b"//# sourceMappingURL=")
            )
        assert read(archive, path) == baseline, path
    return len(payload)


def audit_facade(archive, expected, original):
    meta = json.loads(read(archive, "package/package.json"))
    old = json.loads(read(original, "package/package.json"))
    assert meta["peerDependencies"] == PEERS
    assert meta["exports"] == old["exports"]
    assert meta["dependencies"] == {expected[key]["name"]: expected[key]["version"] for key in ("telegram", "whatsapp")}
    sources = {
        "index": 'export * from "./telegram/index.js";\nexport * from "./whatsapp/index.js";\n',
        "telegram/index": 'export * from "@xpell/agent-channel-telegram";\n',
        "whatsapp/index": 'export * from "@xpell/agent-channel-whatsapp";\n',
    }
    files = {"package/package.json", "package/README.md", "package/LICENSE", "package/CHANGELOG.md"}
    for stem, contents in sources.items():
        for extension in ("js", "d.ts"):
            path = f"package/dist/{stem}.{extension}"
            assert read(archive, path).decode() == contents
            files.add(path)
    assert set(regular_files(archive)) == files


def verify(archives, release, consumer):
    expected = json.loads((HERE / "archives.json").read_bytes())
    resolved = json.loads((consumer / "expected.json").read_bytes())
    records = json.loads((GATE1 / "sealed-sdk.json").read_bytes())
    graph = []
    data_by_package = {}
    for item in records:
        data = (release / item["archive"]).read_bytes()
        check_seal(data, item)
        data_by_package[item["package"]] = data
        if item["package"] != "@xpell/agent-channels":
            with open_package(data) as archive:
                graph.append(compare_installed(consumer, item["package"], archive))
    comparisons = {}
    archives_verified = {}
    with open_package(data_by_package["@xpell/agent-channels"]) as original:
        for key, info in expected.items():
            data = (archives / info["filename"]).read_bytes()
            check_seal(data, info)
            with open_package(data) as archive:
                files = regular_files(archive)
                meta = read(archive, "package/package.json")
                assert b"workspace:" not in meta and b"file:" not in meta
                if key == "facade":
                    audit_facade(archive, expected, original)
                else:
                    comparisons[key] = audit_provider(archive, key, original)
                archives_verified[key] = {"sha256": info["sha256"], "files": sorted(files)}
                if key in resolved["installed"]:
                    graph.append(compare_installed(consumer, info["name"], archive))
                else:
                    assert not installed_roots(consumer, info["name"]), (consumer, info["name"])
    lock_hashes = {}
    for name in ("package-lock.json", "pnpm-lock.yaml"):
        lock_hashes[name] = hashlib.sha256((consumer / name).read_bytes()).hexdigest()
    print(json.dumps({"consumer": resolved, "installed": graph, "lockSha256": lock_hashes,
                      "archives": archives_verified, "providerParityFiles": comparisons}, indent=2))


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("archives", type=Path)
    args.add_argument("sealed", type=Path)
    args.add_argument("consumer", type=Path)
    config = args.parse_args()
    verify(config.archives, config.sealed, config.consumer)
