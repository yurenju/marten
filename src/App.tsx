export function App() {
  return (
    <main style={{ font: '16px/1.6 system-ui, sans-serif', padding: '1.5rem', maxWidth: '40rem' }}>
      <h1 style={{ marginBottom: '.25rem' }}>marten</h1>
      <p style={{ marginTop: 0, color: '#666' }}>骨架階段，尚未實作。</p>

      <p>
        ADR-0005 的 IME spike：<a href={`${import.meta.env.BASE_URL}spike/ime/`}>spike/ime</a>
        <br />
        <small style={{ color: '#666' }}>請用實機的 iOS Safari 或 Android Chrome 開，桌面瀏覽器測不到要測的東西。</small>
      </p>
    </main>
  )
}
