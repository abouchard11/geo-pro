<h1 align="center">geo-pro</h1>

<p align="center"><b>Installs the free Midnight GEO Pro Pack for Claude Code, Hermes or Grok.</b></p>

```
npx github:abouchard11/geo-pro install
```

You need Node 18 or newer and git. There is nothing to sign up for.

The [pack](https://github.com/abouchard11/midnight-seo-skills) is 16 skills for SEO and AI search, with a ready-made staff of agents that can run them.

## Commands

- `install [--host claude|hermes|grok] [--staff] [--profile <hermes-profile>]`
- `update` reinstalls if a newer pack version exists, with the options you chose the first time
- `status` shows the installed version and the newest one

`--host claude` (default) copies `skills/` to `~/.claude/skills/`.
`--host hermes` copies to `~/.hermes/skills/` (or `~/.hermes/profiles/<profile>/skills/`).
`--host grok` copies skills to `~/.geo-pro/grok/skills/`; `--staff` also drops Grok bot cards at `~/.geo-pro/grok`.
With any host, `--staff` copies the named staff bundles to `~/.geo-pro/staff-bundles/`.

A skill you already have under the same name, such as `geo` or `signal`, is overwritten. Back up your own copy first.

The installer downloads the newest zip from the pack's [public GitHub releases](https://github.com/abouchard11/midnight-seo-skills/releases). It keeps one small file, `~/.geo-pro/installed.json`, with the version and the options you chose.

Report a problem: https://github.com/abouchard11/midnight-seo-skills/issues

This installer is MIT. The pack it installs is [Apache-2.0](https://github.com/abouchard11/midnight-seo-skills/blob/main/LICENSE).

---

Built by [Alex Bouchard](https://github.com/abouchard11) at [MidnightDev](https://midnightdev.dev) · [Work with me](https://midnightdev.dev/services)
