export const metadata = { title: "Field Supply", icons: { icon: "data:," } };
export default function Layout({ children }) {
  return (
    <html lang="en">
      <body
        style={{
          fontFamily: "system-ui",
          margin: "8vh auto",
          padding: "0 24px",
          maxWidth: 720,
          background: "#f7f6f1",
          color: "#173f34",
        }}
      >
        {children}
      </body>
    </html>
  );
}
