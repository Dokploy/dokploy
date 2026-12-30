// Valid git branch names per git-check-ref-format rules (including Unicode letters, marks, and digits).
// Rejects shell metacharacters that would enable command injection.
export const VALID_BRANCH_REGEX = /^[\p{L}\p{M}\p{N}._\-/#]+$/u;
