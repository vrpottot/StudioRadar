import React from 'react';
import { Radar, Sparkles, Loader2, ShieldCheck } from 'lucide-react';

export default function Header({ 
  onFullScan,
  onStop,
  lastUpdated,
  isScanningAll,
  leadsCount = 0,
  aiProgressMessage = ''
}) {
  return (
    <header className="top-bar" style={{ background: '#ffffff', borderBottom: '1px solid #e2e8f0', padding: '14px 28px' }}>
      {/* Top Row: Brand & Live Beacon, Segmented Nav, Action Controls */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', flexWrap: 'wrap', gap: '16px' }}>
        
        {/* Brand Identity: StudioRadar AI */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {/* Custom Radar Beacon Mark */}
            <div style={{ 
              width: '36px', 
              height: '36px', 
              borderRadius: '10px', 
              background: 'linear-gradient(135deg, #3730a3 0%, #4f46e5 100%)', 
              display: 'flex', 
              alignItems: 'center', 
              justifyContent: 'center',
              boxShadow: '0 2px 8px rgba(79, 70, 229, 0.28)',
              position: 'relative'
            }}>
              <Radar size={20} color="#ffffff" />
              <div style={{
                position: 'absolute',
                top: '4px',
                right: '4px',
                width: '6px',
                height: '6px',
                borderRadius: '50%',
                background: '#10b981',
                boxShadow: '0 0 6px #10b981'
              }} />
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ fontSize: '18px', fontWeight: 800, color: '#0f172a', letterSpacing: '-0.03em', fontFamily: 'var(--font-heading)' }}>
                  StudioRadar
                </span>
                <span style={{ 
                  fontSize: '10px', 
                  fontWeight: 700, 
                  background: '#eef2ff', 
                  color: '#4f46e5', 
                  padding: '1px 6px', 
                  borderRadius: '4px',
                  fontFamily: 'var(--font-mono)',
                  letterSpacing: '0.04em'
                }}>
                  AI B2B
                </span>
              </div>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span className="pulse-dot" style={{ width: '6px', height: '6px' }} />
                <span>{isScanningAll ? 'Поиск прямых заказчиков выполняется' : 'Готов к поиску прямых заказчиков'}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Quick Scanner Button */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <button
            onClick={onFullScan}
            disabled={isScanningAll}
            className="btn btn-primary"
            style={{ 
              padding: '7px 16px', 
              borderRadius: '8px',
              fontSize: '13px',
              boxShadow: '0 2px 8px rgba(79, 70, 229, 0.25)'
            }}
            type="button"
            title="Запустить глубокий ИИ-поиск коммерческих заказов и открытых брифов"
          >
            {isScanningAll ? (
              <>
                <Loader2 size={14} className="spin" />
                <span>Поиск в открытом вебе...</span>
              </>
            ) : (
              <>
                <Sparkles size={14} />
                <span>Запустить ИИ-радар</span>
              </>
            )}
          </button>
          {isScanningAll && <button type="button" className="btn" onClick={onStop}>Остановить</button>}

        </div>
      </div>

      {/* Second Row: Real-time intelligence summary ticker */}
      <div style={{ 
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'space-between', 
        marginTop: '12px', 
        paddingTop: '10px', 
        borderTop: '1px solid #f1f5f9',
        flexWrap: 'wrap', 
        gap: '12px',
        fontSize: '12px',
        color: '#64748b'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: '#0f172a', fontWeight: 600 }}>
            <ShieldCheck size={14} color="#10b981" />
            <span>Прямые заказчики без посредников (No-Broker)</span>
          </span>

          <span style={{ color: '#94a3b8' }}>•</span>

          <span>
            Данные получены: <strong style={{ color: '#0f172a', fontFamily: 'var(--font-mono)' }}>{lastUpdated ? new Date(lastUpdated).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '—'}</strong>
          </span>

          <span style={{ color: '#94a3b8' }}>•</span>

          <span>
            Лидов в базе РФ/СНГ: <strong style={{ color: '#0f172a', fontFamily: 'var(--font-mono)' }}>{leadsCount}</strong>
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <span style={{ fontSize: '11px', color: '#475467' }}>
            Целевые услуги: 3D моушн, CGI, 2D анимация, видеопродакшн
          </span>
        </div>
      </div>

      {/* Live AI Progress Notification Ticker */}
      {aiProgressMessage && (
        <div style={{
          marginTop: '10px',
          background: '#f8fafc',
          border: '1px solid #e2e8f0',
          borderRadius: '8px',
          padding: '8px 14px',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          fontSize: '12px',
          color: '#1e293b'
        }}>
          {isScanningAll && <Loader2 size={13} className="spin" color="#4f46e5" />}
          <span>{aiProgressMessage}</span>
        </div>
      )}
    </header>
  );
}
