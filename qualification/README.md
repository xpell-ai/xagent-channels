# Gate 2 local qualification

This candidate packages WhatsApp independently and replaces the old package implementation with a compatibility facade. It starts from the accepted Telegram proof at `efb6d320997246588352cf5eb64a6482b9cbefa5`. Telegram's package files and archive remain byte-identical to Gate 1. The working release target is Xpell 2.2.1. The package manifests use source version 2.1.0 and the proof uses exact sealed SDK 2.2.0 peers.

## Package graph

| Consumer | Provider packages |
| --- | --- |
| Original `@xpell/agent-channels@2.2.0` | Both implementations in one archive |
| Standalone Telegram | Telegram only |
| Standalone WhatsApp | WhatsApp only |
| Both standalone | Telegram and WhatsApp |
| Facade only | Facade with both exact-version provider dependencies |
| Mixed imports | The same provider instances are shared between direct and legacy imports |

Agent and Node are peers in every provider package. Node resolves one Core and Node Core through its sealed dependency graph. The facade re-exports each provider from its public root. The two provider artifacts compile the same canonical formatter from `src/outbound-markdown.ts`. Each ships an independent copy of the pure function and shares no formatter state.

## Prepare and pack

Run from a fresh checkout under Node 22.23.1 with npm 10.9.8, pnpm 10.25.0 and Python 3. Run the standalone package checks before installing the root facade. The Gate 1 isolation check detects providers that become visible through the parent checkout's node_modules. Set the build shell file-creation mask to `022` for byte-identical archives. npm records file modes in the tarball. Warm the npm cache and pnpm store with the verified Gate 1 dependency inputs. Use absolute paths for `npm_config_cache`, `GATE1_PNPM_STORE` and `SEALED_SDK_DIR`. `SEALED_SDK_DIR` should contain the SDK archives in `packages/telegram/qualification/sealed-sdk.json`.

```sh
umask 022
out_dir="$(mktemp -d)"
export npm_config_cache
for provider in telegram whatsapp; do
  (
    cd "packages/$provider" &&
    npm ci --offline --no-audit --no-fund &&
    npm test &&
    npm pack --json --pack-destination "$out_dir"
  ) > "$out_dir/$provider.log" || exit
done
mkdir -p work/archives
cp "$out_dir/xpell-agent-channel-telegram-2.1.0.tgz" \
   "$out_dir/xpell-agent-channel-whatsapp-2.1.0.tgz" work/archives/
npm ci --offline --no-audit --no-fund &&
  npm test &&
  npm pack --json --pack-destination "$out_dir"
```

Expected SHA-256 and integrity values are in `archives.json`. The facade's source build lock resolves its two exact version dependencies to the local tarballs under `work/archives`. The published manifest uses version dependencies. The packer includes just the facade entry points and documentation.

## External consumers

From the repository root, run the five profiles in separate directories for both package managers. The fixture overlays only verified local artifact resolutions onto the accepted Gate 1 npm and pnpm locks and writes those locks before install. The exact sealed SDK entries and package snapshots carry over. The facade-only profile declares no direct standalone provider dependency. No workspace links or peer overrides are used.

```sh
for profile in telegram whatsapp both facade mixed; do
  for manager in npm pnpm; do
    fixture="$out_dir/$profile-$manager"
    node qualification/prepare-consumer.mjs "$profile" "$out_dir" "$fixture" || exit
    (
      cd "$fixture" || exit
      if [ "$manager" = npm ]; then
        npm ci --offline --no-audit --no-fund
      else
        pnpm install --offline --frozen-lockfile --store-dir "$GATE1_PNPM_STORE"
      fi &&
        "$manager" run typecheck && "$manager" run build && "$manager" test
    ) > "$fixture/qualification.log" 2>&1 || exit
    python3 qualification/verify-artifacts.py "$out_dir" "$SEALED_SDK_DIR" "$fixture" \
      > "$fixture/graph.json" || exit
  done
done
```

The verifier checks both provider payloads against the sealed legacy archive, the facade entry bytes, tarball contents, installed file bytes and the two lock digests. Provider declarations match the old declarations after stripping source-map comments. The facade's declarations use package re-exports. The mixed profile verifies direct and legacy type compatibility and runtime identity. Provider-only profiles verify the other adapter and facade are absent.

## Baseline and mock host

Reproduce the pre-split baselines from a separate checkout of the Gate 1 bundle and the Agent source at `5e788ab56dda8061c3f64ecc2cc06c84c57070dc`, using Gate 1's qualification guide and its locks. The rebuilt Channels baseline uses the original root and provider subpaths. The independent archive comparison uses the sealed 2.2.0 legacy package. WhatsApp and Telegram source code and the shared formatter are unmodified since that source baseline.

Native tests use an ephemeral XNode loopback listener, two Agents, distinct account bindings and both channel types. They cover exact signature bytes, challenge, identity scope, normalized default dispatch, in-batch duplicate handling, separate delivery status, failure isolation and verified handoff that waits for a controlled acceptance callback. Authorization comes from the fixture's restricted Wormholes gateway. Both partial-boot and connected-request shutdown use explicit channel stop and Node stop.

Telegram's built-in transport has no deadline. A repeated WhatsApp delivery can enter the default path again. Host-owned durable deduplication, connected-client cancellation, disconnected-request drain and any retained trusted runtime callbacks remain host responsibilities. This proof treats the handoff callback as a mock acceptance barrier. Telegram, Meta, Pulse, Starter, ADK adoption, and Xpatial qualification require their own review scope.

## Rollback

End admission, drain admitted work and stop the disposable host. To roll back the facade, restore the previous application lock and install the sealed original `@xpell/agent-channels@2.2.0` artifact and peers. The original root and provider imports and route configuration apply. To restore the accepted standalone Telegram proof, use the Gate 1 bundle and its original tarball whose digest remains in `archives.json`. Restart the selected host in a fresh process. No provider or customer-state migration is needed for this local package proof.
