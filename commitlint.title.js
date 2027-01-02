// For pull request titles, which become the commit on main. commitlint lets through
// what git writes for itself (`fixup! …`, `Merge branch …`, `Revert "…"`), because a
// commit hook meets it on every branch. None of it is a title: git-cliff skips it, and
// the change would be missing from the changelog and the version. A revert is titled
// `revert: …`. The rules stay in .commitlintrc.js.
export default {
  extends: ["./.commitlintrc.js"],
  defaultIgnores: false,
};
