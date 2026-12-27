// shortcut: no mail service yet. On a local origin the message is printed to the console; wire a provider before hosting.
function print(what: string, to: string, secret: string) {
  if (!/^http:\/\/localhost(:\d+)?\/?$/.test(process.env.APP_ORIGIN ?? "http://localhost:8787")) throw new Error("no mail service is configured");
  console.log(`${what} for ${to}: ${secret}`);
}

export const mail = {
  async sendVerification(to: string, code: string): Promise<void> {
    print("Sign-up code", to, code);
  },
  async sendReset(to: string, link: string): Promise<void> {
    print("Password reset link", to, link);
  },
};
