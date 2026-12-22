// shortcut: no mail service yet. On a local origin the link is printed to the console; wire a provider before hosting.
function print(what: string, to: string, link: string) {
  if (!/^http:\/\/localhost[:/]/.test(link)) throw new Error("no mail service is configured");
  console.log(`${what} link for ${to}: ${link}`);
}

export const mail = {
  async sendVerification(to: string, link: string): Promise<void> {
    print("Verification", to, link);
  },
  async sendReset(to: string, link: string): Promise<void> {
    print("Password reset", to, link);
  },
};
