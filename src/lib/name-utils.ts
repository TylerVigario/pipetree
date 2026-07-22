export interface StructuredName {
  firstName: string;
  lastName: string;
}

export function getDisplayName(name: StructuredName): string {
  return `${name.firstName} ${name.lastName}`;
}

export function computeInitials(name: StructuredName): string {
  return (name.firstName.charAt(0) + name.lastName.charAt(0)).toUpperCase();
}
