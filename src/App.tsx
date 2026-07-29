export function App() {
  return (
    <main style={{ font: '16px/1.6 system-ui, sans-serif', padding: '1.5rem', maxWidth: '40rem' }}>
      <h1 style={{ marginBottom: '.25rem' }}>marten</h1>
      <p style={{ marginTop: 0, color: '#666' }}>Skeleton only — nothing implemented yet.</p>

      <p>
        IME spike for ADR-0005: <a href={`${import.meta.env.BASE_URL}spike/ime/`}>spike/ime</a>
        <br />
        <small style={{ color: '#666' }}>
          Open it on a real device (iOS Safari or Android Chrome). Desktop browsers do not
          reproduce what it measures.
        </small>
      </p>
    </main>
  )
}
