# Telegram package qualification

Gate 1 for the prospective Xpell 2.2.1 cohort. The local archive uses the source version 2.1.0 and pins the existing, qualified 2.2.0 SDK. See `sealed-sdk.json` for artifact digests and public source revisions. The checks ran on macOS arm64 with Node 22.23.1, npm 10.9.8, pnpm 10.25.0 and TypeScript 7.0.2.

## Reproduce the packed consumer checks

From the candidate repository root, set `SEALED_SDK_DIR` to the retained 2.2.0 archive directory. These steps use a fresh directory outside the repository.

```sh
qual_dir="$(mktemp -d)"
export npm_config_cache="$qual_dir/npm-cache"
npm --prefix packages/telegram ci --no-fund --no-audit
npm --prefix packages/telegram test
(cd packages/telegram && npm pack --json --pack-destination "$qual_dir") > "$qual_dir/pack.json"

artifact="$qual_dir/xpell-agent-channel-telegram-2.1.0.tgz"
for manager in npm pnpm; do
  consumer_dir="$qual_dir/$manager-consumer"
  node packages/telegram/qualification/prepare-consumer.mjs "$artifact" "$consumer_dir"
  (
    cd "$consumer_dir" || exit
    if [ "$manager" = npm ]; then
      npm ci --no-fund --no-audit
    else
      pnpm install --frozen-lockfile --store-dir "$qual_dir/pnpm-store"
    fi
    "$manager" run typecheck && "$manager" run build && "$manager" test
  ) || exit
  python3 packages/telegram/qualification/verify-artifacts.py "$artifact" "$SEALED_SDK_DIR" "$consumer_dir"     > "$qual_dir/$manager-graph.json" || exit
done
```

Dependency hydration uses the registries and the existing native SQLite dependency. With warm caches, use a second fresh consumer directory, `npm ci --offline` and `pnpm install --offline --frozen-lockfile` with the same cache and store. The fixture uses the sealed SDK pins and permits the approved pnpm build of `better-sqlite3@12.11.1`. The mock runtime tests permit IPv4 loopback sockets and fetch. The adapter's injected fetch returns synthetic Bot API results. These checks need no account, provider session or service.

## Reproduce the source baselines

Use the candidate checkout (whose original root is Channels main `81100a1d4a7bf79a7b0eb6d4f6fac3819695d0fe`) and a clean Agent checkout at `5e788ab56dda8061c3f64ecc2cc06c84c57070dc`. Set `AGENT_CHECKOUT` accordingly. The preparation script copies pinned inputs to separate directories and resolves source workspace selectors to the exact published peers in the copied manifests. Express, SQLite and WebSocket declarations follow the qualified Node consumer. Keep the original manifests and tests in their owning repositories.

```sh
node packages/telegram/qualification/prepare-baselines.mjs "$AGENT_CHECKOUT" "$qual_dir"
for baseline in channels agent; do
  (
    cd "$qual_dir/baseline-$baseline" || exit
    npm ci --no-audit --no-fund &&
      npm run build &&
      ./node_modules/.bin/tsc -p tsconfig.test.json || exit
    if [ "$baseline" = channels ]; then
      node --import ./tests/loopback-only.mjs --test --test-timeout=12000 tests/*.test.mjs
    else
      node --import ./tests/loopback-only.mjs --test --test-timeout=12000 \
        tests/channel.test.mjs tests/lifecycle.test.mjs tests/peer.test.mjs \
        tests/xagent.test.mjs tests/xnode.integration.test.mjs tests/import.test.mjs
    fi
  ) || exit
done
```

The Channels baseline has both root exports and both provider subpaths, and uses a mocked web-server harness for its existing integration test. The packed candidate has just the Telegram exports and runs the real XNode listener. The seven emitted JS files match both the rebuilt Channels baseline and the sealed Channels archive. The seven declarations match after removing the baseline's source-map comments. The Markdown formatter is the same source file in both builds.

## Runtime checks and limits

The fixture uses two Agents with the same local channel ID and distinct exact routes, fake bot credentials and injected mock transports. It checks duplicate IDs and cross-Agent instance ownership, duplicate paths at the host, readiness, crossed secrets, malformed and ignored updates, receive/send command denial, normalized routing, reply ID and formatting, provider acceptance, safe failures and one request per outcome. It closes admission, lets a connected in-flight request finish, stops both adapters and verifies listener shutdown. A separate process exercises partial boot cleanup because the sealed XNode requires a fresh process after stop.

The Agent-bound receive closure assumes a trusted adapter. A caller that retains that closure after stop has responsibilities beyond the scope of this package. The released Telegram adapter clears its binding on stop. The proof checks that a previously bound route and a retained adapter instance cannot dispatch after stop. Host policy owns admission, disconnected-request drain and durable deduplication of separate provider deliveries. Telegram's fetch has no built-in deadline. The fixture injects a timeout result and verifies one uncertain outcome without resend. Neither the test nor packaging changes that contract.

## Rollback

Stop the disposable host and remove the candidate dependency from the consumer. Restore the original consumer lock, `@xpell/agent-channels@2.2.0` sealed archive and route config, then reinstall and start a fresh process. The source branch keeps the root adapter, exports and route behavior intact. The archive and source baseline checks give the reference for that comparison. Gate 2 needs separate approval.
