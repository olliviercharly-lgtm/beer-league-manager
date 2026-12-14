'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { SkeletonList } from '@/app/components/SkeletonCard'
import { loadBeerCounts, packsLabel, seasonLabel } from '@/lib/beerStats'

const CLUB_BLUE = '#003F6E'

type Player = { id: string; first_name: string; last_name: string }

export default function BeerRanking() {
  const supabase = createClient()
  const router = useRouter()
  const [me, setMe] = useState<{ id: string } | null>(null)
  const [players, setPlayers] = useState<Player[]>([])
  const [beerCounts, setBeerCounts] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    async function load() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      const [meResult, playersResult, beerResult] = await Promise.all([
        supabase.from('players').select('id').eq('auth_user_id', user.id).single(),
        supabase.from('players').select('id, first_name, last_name'),
        loadBeerCounts(supabase),
      ])
      setMe(meResult.data)
      setPlayers(playersResult.data || [])
      setBeerCounts(beerResult)
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const ranking = useMemo(() => {
    const ranked = players
      .map((p) => ({ player: p, count: beerCounts[p.id] || 0 }))
      .filter((r) => r.count > 0)
      .sort((a, b) => b.count - a.count || a.player.first_name.localeCompare(b.player.first_name))
    // Rang partagé en cas d'égalité (deux joueurs à 4 packs sont tous les deux 2e)
    const withRanks: { player: Player; count: number; rank: number }[] = []
    for (let i = 0; i < ranked.length; i++) {
      const sameAsPrevious = i > 0 && ranked[i].count === ranked[i - 1].count
      withRanks.push({ ...ranked[i], rank: sameAsPrevious ? withRanks[i - 1].rank : i + 1 })
    }
    return withRanks
  }, [players, beerCounts])

  if (loading) return <SkeletonList count={1} lines={2} />

  // Replié : seulement le(s) premier(s) (plusieurs en cas d'égalité)
  const visible = expanded ? ranking : ranking.filter((r) => r.rank === 1)
  const hasMore = ranking.some((r) => r.rank > 1)

  return (
    <div className="blm-card" style={{ marginBottom: 32 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <div style={{ fontWeight: 'bold', fontSize: 16 }}>🍺 Les mécènes de la saison</div>
        <div style={{ fontSize: 12, color: '#888' }}>Saison {seasonLabel()}</div>
      </div>

      {ranking.length === 0 ? (
        <div style={{ fontSize: 14, color: '#666' }}>
          Aucun pack ramené pour l&apos;instant cette saison. Le premier mécène entrera dans la légende.
        </div>
      ) : (
        <>
          {visible.map((r) => {
            const medal = r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : `${r.rank}.`
            const isMeRow = r.player.id === me?.id
            const isLeader = r.rank === 1
            return (
              <div
                key={r.player.id}
                onClick={() => router.push(`/vestiaire?player=${r.player.id}`)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10, borderRadius: 10, cursor: 'pointer',
                  padding: isLeader ? '12px 10px' : '8px 10px',
                  background: isMeRow ? '#FBF3DD' : isLeader ? '#FFF8E6' : 'transparent',
                  marginBottom: isLeader ? 4 : 0,
                }}
              >
                <span style={{ width: 32, textAlign: 'center', fontSize: isLeader ? 26 : r.rank <= 3 ? 20 : 14, fontWeight: 700, color: '#666', flexShrink: 0 }}>{medal}</span>
                <span style={{ flex: 1, minWidth: 0, fontWeight: isLeader ? 700 : 500, fontSize: isLeader ? 17 : 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {r.player.first_name} {r.player.last_name}
                  {isMeRow && <span style={{ fontSize: 11, color: '#8A6D1A', marginLeft: 6 }}>(moi)</span>}
                </span>
                <span style={{ fontWeight: 700, color: '#8A6D1A', whiteSpace: 'nowrap', fontSize: isLeader ? 16 : 14 }}>{packsLabel(r.count)}</span>
              </div>
            )
          })}
          {hasMore && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              style={{ marginTop: 6, background: 'none', border: 'none', padding: 0, color: CLUB_BLUE, fontWeight: 600, fontSize: 13, cursor: 'pointer' }}
            >
              {expanded ? 'Réduire ▴' : 'Voir le classement complet ▾'}
            </button>
          )}
        </>
      )}
    </div>
  )
}
