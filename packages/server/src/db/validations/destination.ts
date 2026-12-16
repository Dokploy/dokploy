export const ADDITIONAL_FLAG_REGEX = /^--[a-zA-Z0-9-]+(=[a-zA-Z0-9._:/@-]+)?$/;
export const ADDITIONAL_FLAG_ERROR =
	"Invalid flag format. Must start with -- (e.g. --s3-sign-accept-encoding=false)";
export const DISALLOWED_ADDITIONAL_FLAG_REGEX = /^--s3-env-auth(=|$)/i;
export const DISALLOWED_ADDITIONAL_FLAG_ERROR =
	"The --s3-env-auth flag is not allowed in additional flags";

export const isDisallowedAdditionalFlag = (flag: string) =>
	DISALLOWED_ADDITIONAL_FLAG_REGEX.test(flag.trim());
