// Conventional Commits as @tylervigario/commitlint-config defines them: a type and a
// description, the eleven familiar types in any case, and no style rules. Capitals,
// length and full stops all pass, so Dependabot's "Bump …" does too.
//
// The type carries the release impact and the scope says where in the codebase. Which
// types release is cliff.toml's question: `feat` a minor, `fix` and `revert` a patch,
// the rest nothing. So a fix to the CI is `ci: …`, not `fix(ci): …`.
export default {
  extends: ["@tylervigario/commitlint-config"],
};
