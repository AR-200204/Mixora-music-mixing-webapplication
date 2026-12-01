export const PROJECT_NAME_MAX = 60;

/** Returns an error message, or undefined when the name is valid. */
export function validateProjectName(raw: string): string | undefined {
  const name = raw.trim();
  if (name.length === 0) return 'Please enter a project name.';
  if (name.length < 2) return 'The name should be at least 2 characters.';
  if (name.length > PROJECT_NAME_MAX) return `The name can be at most ${PROJECT_NAME_MAX} characters.`;
  return undefined;
}
