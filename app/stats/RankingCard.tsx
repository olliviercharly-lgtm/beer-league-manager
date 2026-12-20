'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

const CLUB_BLUE = '#003F6E'

export type RankingRow = {
  /** Identifiant unique de la ligne (par défaut : playerId) */
  key?: string
  /** Joueur dont la fiche s'ouvre au clic */
  playerId: string
  /** Joueurs concernés, pour surligner la ligne du joueur connecté (par défaut : playerId) */
  playerIds?: string[]
  name: string
  /** Valeur utilisée pour le classement et les égalités */
  value: number
  /** Texte affiché à droite (ex : "4 packs", "75 %") */
  label: string
  /** Petite précision sous le nom (ex : "6 V / 8 matchs") */
  detail?: string
}

type Props = {
  icon: string
  title: string
  subtitle?: string
  rows: RankingRow[]
  /** 'desc' : le plus grand est 1er ; 'asc' : le plus petit est 1er */
  order?: 'desc' | 'asc'
  meId?: string | null
  emptyText: string
  accent?: string
  leaderBackground?: string
}

export default function RankingCard({
  icon, title, subtitle, rows, order = 'desc', meId, emptyText,
  accent = '#8A6D1A', leaderBackground = '#FFF8E6',
}: Props) {
  const router = useRouter()
  const [expanded, setExpanded] = useState(false)

  const sorted = [...rows].sort((a, b) =>
    (order === 'desc' ? b.value - a.value : a.value - b.value) || a.name.localeCompare(b.name)
  )
  // Rang partagé en cas d'égalité (deux joueurs à égalité sont tous les deux 2e)
  const ranked: (RankingRow & { rank: number })[] = []
  sorted.forEach((r, i) => {
    const same = i > 0 && r.value === sorted[i - 1].value
    ranked.push({ ...r, rank: same ? ranked[i - 1].rank : i + 1 })
  })

  const leaders = ranked.filter((r) => r.rank === 1)
  const hasMore = ranked.some((r) => r.rank > 1)

  // Fenêtre ouverte : on bloque le défilement de la page et on ferme avec Échap
  useEffect(() => {
    if (!expanded) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setExpanded(false) }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', onKey)
    }
  }, [expanded])

  function renderRow(r: RankingRow & { rank: number }, highlightLeader: boolean) {
    const medal = r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : `${r.rank}.`
    const isMeRow = !!meId && (r.playerIds ?? [r.playerId]).includes(meId)
    const isLeader = highlightLeader && r.rank === 1
    return (
      <div
        key={r.key ?? r.playerId}
        onClick={() => router.push(`/vestiaire?player=${r.playerId}`)}
        style={{
          display: 'flex', alignItems: 'center', gap: 10, borderRadius: 10, cursor: 'pointer',
          padding: isLeader ? '12px 10px' : '9px 10px',
          background: isMeRow ? '#EAF2FB' : isLeader ? leaderBackground : 'transparent',
          marginBottom: isLeader ? 4 : 0,
        }}
      >
        <span style={{ width: 32, textAlign: 'center', fontSize: isLeader ? 26 : r.rank <= 3 ? 20 : 14, fontWeight: 700, color: '#666', flexShrink: 0 }}>{medal}</span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: 'block', fontWeight: isLeader ? 700 : 500, fontSize: isLeader ? 17 : 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {r.name}
            {isMeRow && <span style={{ fontSize: 11, color: CLUB_BLUE, marginLeft: 6 }}>(moi)</span>}
          </span>
          {r.detail && <span style={{ display: 'block', fontSize: 12, color: '#888' }}>{r.detail}</span>}
        </span>
        <span style={{ fontWeight: 700, color: accent, whiteSpace: 'nowrap', fontSize: isLeader ? 16 : 14 }}>{r.label}</span>
      </div>
    )
  }

  return (
    <div className="blm-card" style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <div style={{ fontWeight: 'bold', fontSize: 16 }}>{icon} {title}</div>
        {subtitle && <div style={{ fontSize: 12, color: '#888' }}>{subtitle}</div>}
      </div>

      {ranked.length === 0 ? (
        <div style={{ fontSize: 14, color: '#666' }}>{emptyText}</div>
      ) : (
        <>
          {leaders.map((r) => renderRow(r, true))}
          {hasMore && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              style={{ marginTop: 6, background: 'none', border: 'none', padding: 0, color: CLUB_BLUE, fontWeight: 600, fontSize: 13, cursor: 'pointer' }}
            >
              Voir le classement complet ({ranked.length}) ›
            </button>
          )}
        </>
      )}

      {expanded && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          onClick={() => setExpanded(false)}
          style={{
            position: 'fixed', inset: 0, zIndex: 300, background: 'rgba(0,0,0,0.4)',
            display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
            animation: 'blmFadeIn 0.2s ease-out',
          }}
        >
          <style>{`
            @keyframes blmFadeIn { from { opacity: 0 } to { opacity: 1 } }
            @keyframes blmSheetUp { from { transform: translateY(100%) } to { transform: translateY(0) } }
          `}</style>
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%', maxWidth: 640, maxHeight: '80vh', background: '#fff',
              borderRadius: '20px 20px 0 0', boxShadow: '0 -4px 20px rgba(0,0,0,0.15)',
              display: 'flex', flexDirection: 'column',
              animation: 'blmSheetUp 0.25s ease-out',
              paddingBottom: 'env(safe-area-inset-bottom)',
            }}
          >
            <div style={{ padding: '10px 16px 12px', borderBottom: '1px solid #EEE' }}>
              <div style={{ width: 40, height: 4, borderRadius: 2, background: '#DDD', margin: '0 auto 12px' }} />
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 'bold', fontSize: 17 }}>{icon} {title}</div>
                  {subtitle && <div style={{ fontSize: 12, color: '#888', marginTop: 2 }}>{subtitle}</div>}
                </div>
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  aria-label="Fermer"
                  style={{ border: '1px solid #ddd', borderRadius: '50%', width: 32, height: 32, background: '#fff', cursor: 'pointer', flexShrink: 0 }}
                >
                  ✕
                </button>
              </div>
            </div>
            <div style={{ overflowY: 'auto', padding: '8px 10px 16px', overscrollBehavior: 'contain' }}>
              {ranked.map((r) => renderRow(r, true))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
