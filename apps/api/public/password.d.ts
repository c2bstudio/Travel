export const MIN_LENGTH: number;
export const MAX_LENGTH: number;
export function passwordProblem(password: string, email?: string, name?: string): string;
export function passwordStrength(password: string, email?: string, name?: string): "" | "Weak" | "Good" | "Strong";
