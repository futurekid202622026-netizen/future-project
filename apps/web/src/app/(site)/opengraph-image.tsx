import { ImageResponse } from 'next/og'

export const alt = 'Future Kid Academy — Nursery and early learning'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

export default function ShareImage() {
  return new ImageResponse(
    <div
      style={{
        display: 'flex',
        width: '100%',
        height: '100%',
        background: '#f6f1e8',
        color: '#16233f',
        padding: '80px',
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'column',
        borderBottom: '24px solid #ff7a45',
      }}
    >
      <div style={{ display: 'flex', fontSize: 86, fontWeight: 700 }}>Future Kid Academy</div>
      <div style={{ display: 'flex', marginTop: 28, fontSize: 38, color: '#5c6b87' }}>
        Nursery and early learning
      </div>
      <div style={{ display: 'flex', marginTop: 52, gap: 28 }}>
        <div style={{ width: 64, height: 64, background: '#d6eafb', borderRadius: '50%' }} />
        <div style={{ width: 64, height: 64, background: '#fde0e9', borderRadius: '50%' }} />
        <div style={{ width: 64, height: 64, background: '#dff3e3', borderRadius: '50%' }} />
      </div>
    </div>,
    size,
  )
}
