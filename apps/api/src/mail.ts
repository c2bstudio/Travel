// shortcut: no mail service yet. On a local origin the link is printed to the console; wire a provider before hosting.
export const mail = {
  async sendVerification(to: string, link: string): Promise<void> {
    if (!/^http:\/\/localhost[:/]/.test(link)) throw new Error("no mail service is configured");
    console.log(`Verification link for ${to}: ${link}`);
  },
};
