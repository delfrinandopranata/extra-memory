# Contributing

[![Checks on main](https://img.shields.io/github/actions/workflow/status/delfrinandopranata/extra-memory/check.yml?branch=main&label=checks)](https://github.com/delfrinandopranata/extra-memory/actions/workflows/check.yml?query=branch%3Amain)
[![Commits: Conventional Commits](https://img.shields.io/badge/commits-Conventional_Commits-0b5fa5)](https://www.conventionalcommits.org/en/v1.0.0/)
[![Versions: Semantic Versioning](https://img.shields.io/badge/versions-SemVer-0b5fa5)](https://semver.org/)
[![Conduct: Contributor Covenant 3.0](https://img.shields.io/badge/conduct-Contributor_Covenant_3.0-0b5fa5)](CODE_OF_CONDUCT.md)

Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md). What you contribute gets the
[Apache License 2.0](LICENSE), like the rest of the project.

## Set up

You need [Bun](https://bun.sh) 1.4 or later. The API tests run on the built-in database. To run them on
a Postgres server too, give them an empty database that may be thrown away.

```bash
bun install
bun run typecheck
bun run check:docs
TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/xm_test bun test
```

The name of that database must end in `_test`. Pull requests are checked with both.

## Standards

| For | Follow | In this repository |
|---|---|---|
| Commit messages | [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) | `type(scope): description`. Checked on every pull request |
| Version numbers | [Semantic Versioning](https://semver.org/) | The version is in `package.json` |
| Command line | [Command Line Interface Guidelines](https://clig.dev/) | Results on standard output, `--json`, `--help` with examples, exit codes 0, 1 and 2 |
| Documentation | [Diátaxis](https://diataxis.fr/) | One page, one job: tutorial, how-to guide, reference or explanation |
| Roadmap | [GitHub's public roadmap](https://github.com/github/roadmap) | [ROADMAP.md](ROADMAP.md) |
| Accessibility | [The A11Y Project checklist](https://www.a11yproject.com/checklist/) | [Accessibility policy](policies/accessibility.md) |
| Policies | [Basecamp's policies](https://github.com/basecamp/policies) | [policies/](policies/README.md) |
| Conduct | [Contributor Covenant 3.0](https://www.contributor-covenant.org/version/3/0/) | [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) |

Every Markdown file has badges under its title. Each has a text alternative, and says nothing that only its color shows.

## Commit messages

- Types: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci`, `chore`, `style`, `revert`.
- A change that breaks the public interface has `!` before the colon, or a `BREAKING CHANGE:` footer.

## Release a version

1. Pick the number: `fix` raises the last part, `feat` the middle part, a breaking change the first part.
2. Set it in `package.json` and describe the changes in [CHANGELOG.md](CHANGELOG.md).
3. Merge. When the checks pass on `main`, GitHub publishes the release `v<version>` with that part of the changelog.

A merge that keeps the version releases nothing. Merge one version at a time, and wait for its release.
