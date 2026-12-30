// Valid git branch names per git-check-ref-format rules (including Unicode letters/digits).
// Rejects shell metacharacters that would enable command injection.
export const VALID_BRANCH_REGEX = /^[\p{L}\p{N}._\-/#]+$/u;
