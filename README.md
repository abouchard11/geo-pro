<h1 align="center">geo-pro</h1>

<p align="center"><b>Install the Midnight GEO Pro Pack from a license key. The buyer never touches a zip.</b></p>

```
npx geo-pro install --license MDGP-XXXX-XXXX-XXXX-XXXX
```

Until this package is on npm (first publish is a human go from Alex):

```
npx github:abouchard11/geo-pro -- install --license MDGP-XXXX-XXXX-XXXX-XXXX
```

## Commands

- `install --license <key> [--host claude|hermes|grok] [--staff] [--profile <hermes-profile>]`
- `update --license <key>` — reinstall if a newer pack version exists
- `status --license <key>` — installed vs latest, license valid

`--host claude` (default) copies `skills/` to `~/.claude/skills/`.
`--host hermes` copies to `~/.hermes/skills/` (or `~/.hermes/profiles/<profile>/skills/`).
`--host grok` copies skills to `~/.geo-pro/grok/skills/`; `--staff` also drops Grok bot cards at `~/.geo-pro/grok`.

The license key is sent only to `https://midnightdev.dev` over HTTPS. A sha256 digest is stored in `~/.geo-pro/installed.json`. The key itself is never written to disk.

Support: support@midnightdev.dev

This CLI is MIT. The pack it installs is proprietary (Midnight GEO Pro Pack, single-seat commercial license).

---

Built by [Alex Bouchard](https://github.com/abouchard11) at [MidnightDev](https://midnightdev.dev) · [Work with me](https://midnightdev.dev/services)
