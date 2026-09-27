# Project rules

## Git workflow

- **Do all work on `develop`.** Never commit directly to `main`.
- If the session starts on `main`, run `git switch develop` before editing files.
- When a feature or major bug fix is ready, merge into `main` and push:
  ```
  git switch main
  git merge develop
  git push
  ```
- A pre-commit hook blocks commits on `main` (merge commits are allowed).
  After cloning, enable it once: `git config core.hooksPath .githooks`
