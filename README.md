# git-wrapped

A Spotify Wrapped for your Git year. It reads your commits, pull requests and reviews from GitHub, or your commits from local repositories, and shows your year as an animated story in the browser, with a shareable summary card at the end.

![Summary card](docs/summary-card.png)

## Quick start

```sh
npx @mwawa/git-wrapped
```

Without a path, the CLI reads your activity on GitHub through the GitHub CLI and opens the story at a local address.

```sh
npx @mwawa/git-wrapped ~/code
```

With one or more paths, it finds the local repositories under those folders and reads your commits from them.

To install it once and run it as `git-wrapped`:

```sh
npm install -g @mwawa/git-wrapped
git-wrapped
```

## Requirements

- Node 24 or newer
- For GitHub: the [GitHub CLI](https://cli.github.com) (`gh`) on your `PATH`, logged in (`gh auth login`)
- For local folders: `git` on your `PATH`

## Usage

```
git-wrapped [path...] [options]
```

| Flag | Description |
| --- | --- |
| `[path...]` | Folders to search for local Git repositories. Without a path, GitHub is read. |
| `--year <yyyy>` | Year to analyse. Default: last year until the end of January, then this year. |
| `--timezone <zone>` | GitHub only: time zone for commit times, for example `Europe/Berlin`. Default: the time zone of this machine. |
| `--email <address>` | Local only: extra author email that counts as you. Repeatable. |
| `--ai <auto\|ollama\|claude\|codex\|none>` | Commentary provider. Default: `auto`. |
| `--no-open` | Do not open the browser. The address is printed either way. |
| `--port <n>` | Port for the local server. Default: a random free port. |
| `--help`, `-h` | Show the help. |
| `--version` | Show the version. |

Without `gh`, or without a `gh` login, the tool stops with a hint. It never falls back to local mode on its own.

## How it works

With GitHub (no path):

1. Asks GitHub, through your `gh` login, which repositories hold your commits that year.
2. Reads your commits, pull requests and reviews. The tool only reads.
3. Computes the statistics and, depending on `--ai`, generates the commentary.
4. Starts a local server and opens the story in your browser. Press Ctrl+C to stop it.

With local folders (one or more paths):

1. Finds the Git repositories under the given folders.
2. Works out which author emails are yours.
3. Reads that year's commits from each repository with the `git` CLI.
4. Computes the statistics, generates the commentary and starts the server as above.

## The story

One card per finding, each with its own chart:

- Your commits and active days.
- Your year as a calendar of days, with the busiest month and day.
- Your repositories, split by share of commits.
- Your busiest hour and weekday, as a day of bars.
- Your typical day, from the first commit to the last, with a heatmap of your week and the weeks you were active.
- Your longest streak and your longest break.
- Your main languages, by lines changed.
- Your commit types (features, fixes, refactors, docs, tests, chores and more), from Conventional Commits prefixes.
- Lines added and deleted, with the size of a typical and of your largest commit.
- Your most-changed file, favorite words and mood, Friday-evening commits, pull requests, reviews and commits with AI help.

Cards whose data is missing are left out.

The summary card at the end is the one to share: your archetype, the numbers behind it, other archetypes your year also fits, six key numbers, the year as a strip of days, and the roast. It never shows names.

## GitHub or local

| | GitHub | Local |
| --- | --- | --- |
| Commits that count | Commits on default branches, whose email is linked to your GitHub account | Commits on all branches, whose email is detected as yours |
| Commit times | Stored in UTC by GitHub, converted to this machine's time zone or `--timezone` | The time of the commit itself |
| Most-changed file, languages | Not available | Shown |
| Calendar, typical day, busiest day, longest break | Shown, by the commit time in your time zone | Shown, by the commit's own time |
| Commit sizes | Large commits whose line lookup was skipped or failed are left out | All commits |
| Pull request and review cards | Shown. Reviews of your own pull requests do not count | Not available |
| Line counts | Lockfiles and generated files are filtered only for commits with more than 2,000 changed lines, at most 100 such lookups per run. Large commits whose lookup is skipped, fails or is cut short by GitHub are left out of the line counts. Smaller commits count unfiltered | Lockfiles and generated files are always filtered |

## Privacy

Everything is computed on your machine. With GitHub, the data is downloaded to your machine through your own `gh` login and goes nowhere else. The tool only reads, and it never reads or stores your token. The only thing that can go elsewhere is the input to the optional commentary, depending on `--ai`:

| Option | What it sees | Where it goes |
| --- | --- | --- |
| Ollama | Statistics, repository and file names, and a sample of commit subjects | Stays on your machine |
| Claude Code, Codex | Numbers and derived categories only (for example commits per month, never per day), never names or commit text. `--ai claude` or `--ai codex` counts as your consent and sends without a prompt. With `--ai auto` you are asked first, with a preview of exactly what is sent | Sent through the tool you chose |
| `none`, or nothing installed | Nothing | Nothing leaves the machine. Commentary is rule-based |

Only models stored locally in Ollama are used. Cloud models that Ollama lists (for example names ending in `-cloud` or `:cloud`) are skipped; if Ollama has no local model, it counts as not available.

With `--ai auto`, Ollama is used if it is available, without asking, because nothing leaves your machine. Otherwise Claude Code or Codex is used only after you confirm an interactive prompt that shows the exact data. In a non-interactive shell, `auto` never uses a cloud tool.

Also:

- The local server binds to `127.0.0.1` only.
- There is no telemetry.
- Repository and file names are hidden on the cards and in exported images until you choose "Show names".
- Commentary written by Ollama can quote names and commit subjects, so it is hidden as a whole until you choose "Show names". Until then the cards and exported images show the built-in commentary.

## Which commits count

On GitHub, only commits on default branches count, and only commits whose email is linked to your GitHub account. Unmerged branches do not count. A squash merge counts as one commit. Merge commits never count.

For local folders, identities are detected from the global `user.email`, the `user.email` that applies in each repository (including `includeIf` sections), and any `--email` flags. `.mailmap` is applied. `--email` has no effect on GitHub.

These do not count:

- Merge commits.
- Lockfiles (on GitHub only in commits over 2,000 changed lines, see above; any `*.lock`, `*-lock.json` or `*-lock.yaml` file, plus `go.sum`, `bun.lockb`, `npm-shrinkwrap.json` and `packages.lock.json`), generated and vendored files (`dist`, `build`, `target`, `vendor`, `node_modules`, `.min.js`, source maps, snapshots) in the line and file statistics.

The AI share is a lower bound. Only commits with a recognisable trailer (a `Co-Authored-By` line naming an AI tool, or a "Generated with ..." line) are counted.

## Known limitations

- Organizations that require SSO are skipped, with a warning, until the `gh` token is authorized for them (`gh auth refresh`).
- If the GitHub rate limit is used up, the run ends with the time it resets. No server is started.
- Claude Code and Codex commentary is not offered on Windows yet.
- Commit message analysis assumes English messages and Conventional Commits.
- A year needs at least 20 commits. With fewer, git-wrapped says so and exits without starting the server.

## Development

```sh
npm install
npm test
npm run build
npm run dev:web
```

## License

MIT
