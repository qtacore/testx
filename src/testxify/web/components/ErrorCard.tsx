export function ErrorCard({ title, message }: { title: string; message: string }) {
  return (
    <div className="error-card" role="alert">
      <h2>{title}</h2>
      <p>{message}</p>
    </div>
  );
}
