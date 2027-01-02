// For pull request titles, which become the commit on main. .commitlintrc.js lets
// through what git writes on a branch, such as `fixup! …` and `Merge branch …`, because
// a commit hook meets it every day. None of it is a title: git-cliff skips it, and the
// change would be missing from the changelog and the version. A revert is titled
// `revert: …`. The rules stay in .commitlintrc.js.
export default {
  extends: ["./.commitlintrc.js"],
  ignores: [],
};
