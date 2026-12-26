export class AuthenticationError extends Error {
  constructor(message = "Authentication required.") {
    super(message);
    this.name = "AuthenticationError";
  }
}

export class AuthorizationError extends Error {
  constructor(message = "You do not have permission for this action.") {
    super(message);
    this.name = "AuthorizationError";
  }
}

/** An error whose message is written for, and safe to show to, the person using the app. */
export class UserFacingError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "UserFacingError";
  }
}

// Names are compared as well because bundling can load this module twice,
// which makes `instanceof` fail across the copies.
export function isAuthenticationError(error: unknown) {
  return error instanceof AuthenticationError || hasName(error, "AuthenticationError");
}

export function isAuthorizationError(error: unknown) {
  return error instanceof AuthorizationError || hasName(error, "AuthorizationError");
}

export function isUserFacingError(error: unknown): error is UserFacingError {
  return error instanceof UserFacingError || hasName(error, "UserFacingError");
}

function hasName(error: unknown, name: string) {
  return error instanceof Error && error.name === name;
}
