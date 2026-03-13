import type { Metadata } from "next";import "./globals.css";
export const metadata:Metadata={title:{default:"Blockslips",template:"%s · Blockslips"},description:"Blockchain invoice slips for transparent receivables financing on Stellar."};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="en"><body><a className="skip" href="#main">Skip to main content</a>{children}</body></html>}
