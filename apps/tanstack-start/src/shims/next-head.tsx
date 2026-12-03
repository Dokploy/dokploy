import type { ReactNode } from "react";

// React 19 hoists <title>, <meta> and <link> to the document head on its own.
const Head = ({ children }: { children?: ReactNode }) => children;

export default Head;
