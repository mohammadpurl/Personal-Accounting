import type {ReactNode} from 'react';

// The signed-in workspace owns navigation and data for every project route.
export default function AppLayout({children}:{children:ReactNode}) {
  return children;
}
