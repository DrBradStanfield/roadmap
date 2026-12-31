# Where the releases are

This project ships from `main` many times a week, so changes are not listed here.

- **What changed:** the [merged pull requests](https://github.com/DrBradStanfield/roadmap/pulls?q=is%3Apr+is%3Amerged).
- **Website and servers:** the [Deploy runs](https://github.com/DrBradStanfield/roadmap/actions/workflows/deploy.yml). A green run names its commit and which parts it published.
- **GitHub Pages:** the [Pages runs](https://github.com/DrBradStanfield/roadmap/actions/workflows/pages.yml).
- **iPhone app's engine:** `ios/engine-release/`, one folder for each kind of app build. Its `built-from` file names the commit.
- **Assistant connector:** the [GitHub releases](https://github.com/DrBradStanfield/roadmap/releases).

To undo a release: [docs/deploy-runbook.md](docs/deploy-runbook.md), "Roll back a bad deploy".
