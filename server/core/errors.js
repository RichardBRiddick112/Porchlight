// An error whose message is written for the person using the app. Anything else is shown as a generic failure.
export class UserError extends Error {
  constructor(message, code = 'invalid') {
    super(message);
    this.code = code;
  }
}
