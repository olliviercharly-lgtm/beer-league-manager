'use client'

import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { SkeletonList } from '@/app/components/SkeletonCard'
import { loadBeerCounts, packsLabel, seasonLabel, seasonStart } from '@/lib/beerStats'
import RankingCard, { type RankingRow } from './RankingCard'

// Nombre minimum de matchs joués pour entrer dans les classements au taux de victoire
// (évite qu'un joueur à 1 match / 1 victoire soit "Top player" avec 100 %)
const MIN_MATCHES_FOR_RATE = 3

type Player = { id: string; first_name: string; last_name: string; team: string }
type AttendanceRow = { player_id: string; training_id: string; team: string | null }
type ResultRow = { training_id: string; score_noir: number; score_blanc: number }

export default function Rankings() {
  const supabase = createClient()
  const [meId, setMeId] = useState<string | null>(null)
  const [players, setPlayers] = useState<Player[]>([])
  const [attendance, setAttendance] = useState<AttendanceRow[]>([])
  const [results, setResults] = useState<ResultRow[]>([])
  const [beerCounts, setBeerCounts] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function load() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      const now = new Date()
      const [meRes, playersRes, attendanceRes, trainingsRes, beerRes] = await Promise.all([
        supabase.from('players').select('id').eq('auth_user_id', user.id).single(),
        supabase.from('players').select('id, first_name, last_name, team'),
        supabase.from('attendance').select('player_id, training_id, team').eq('status', 'present'),
        supabase
          .from('trainings')
          .select('id')
          .gte('date_time', seasonStart(now).toISOString())
          .lt('date_time', now.toISOString()),
        loadBeerCounts(supabase),
      ])
      const seasonTrainingIds = (trainingsRes.data || []).map((t: { id: string }) => t.id)
      const resultsRes = seasonTrainingIds.length > 0
        ? await supabase.from('results').select('training_id, score_noir, score_blanc').in('training_id', seasonTrainingIds)
        : { data: [] as ResultRow[] }

      setMeId(meRes.data?.id ?? null)
      setPlayers(playersRes.data || [])
      setAttendance(attendanceRes.data || [])
      setResults(resultsRes.data || [])
      setBeerCounts(beerRes)
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Matchs joués / victoires par joueur sur la saison : un match compte quand le joueur
  // était présent et que la feuille de match (résultat) a été saisie.
  const statsByPlayer = useMemo(() => {
    const resultsByTraining: Record<string, ResultRow> = {}
    results.forEach((r) => { resultsByTraining[r.training_id] = r })
    const map: Record<string, { matches: number; wins: number }> = {}
    attendance.forEach((a) => {
      const player = players.find((p) => p.id === a.player_id)
      const result = resultsByTraining[a.training_id]
      if (!player || !result) return
      if (!map[a.player_id]) map[a.player_id] = { matches: 0, wins: 0 }
      map[a.player_id].matches += 1
      const team = a.team ?? player.team
      const mine = team === 'noir' ? result.score_noir : result.score_blanc
      const other = team === 'noir' ? result.score_blanc : result.score_noir
      if (mine > other) map[a.player_id].wins += 1
    })
    return map
  }, [attendance, results, players])

  const nameOf = (p: Player) => `${p.first_name} ${p.last_name}`

  const beerRows: RankingRow[] = players
    .filter((p) => (beerCounts[p.id] || 0) > 0)
    .map((p) => ({ playerId: p.id, name: nameOf(p), value: beerCounts[p.id], label: packsLabel(beerCounts[p.id]) }))

  const matchesRows: RankingRow[] = players
    .filter((p) => (statsByPlayer[p.id]?.matches || 0) > 0)
    .map((p) => {
      const n = statsByPlayer[p.id].matches
      return { playerId: p.id, name: nameOf(p), value: n, label: `${n} match${n > 1 ? 's' : ''}` }
    })

  const rateRows: RankingRow[] = players
    .filter((p) => (statsByPlayer[p.id]?.matches || 0) >= MIN_MATCHES_FOR_RATE)
    .map((p) => {
      const s = statsByPlayer[p.id]
      const pct = Math.round((s.wins / s.matches) * 100)
      return {
        playerId: p.id,
        name: nameOf(p),
        // départage à taux égal : celui qui a joué le plus de matchs passe devant
        value: pct + s.matches / 10000,
        label: `${pct} %`,
        detail: `${s.wins} V / ${s.matches} matchs`,
      }
    })

  // Chat noir : même liste, mais le moins bon taux en tête (à taux égal, le plus de matchs)
  const blackCatRows: RankingRow[] = rateRows.map((r) => {
    const s = statsByPlayer[r.playerId]
    return { ...r, value: Math.round((s.wins / s.matches) * 100) - s.matches / 10000 }
  })

  if (loading) return <SkeletonList count={3} lines={2} />

  const season = `Saison ${seasonLabel()}`
  const rateNote = `Saison ${seasonLabel()} · min. ${MIN_MATCHES_FOR_RATE} matchs`

  return (
    <div style={{ marginBottom: 32 }}>
      <RankingCard
        icon="🍺"
        title="Les mécènes de la saison"
        subtitle={season}
        rows={beerRows}
        meId={meId}
        emptyText="Aucun pack ramené pour l'instant cette saison. Le premier mécène entrera dans la légende."
      />
      <RankingCard
        icon="🏒"
        title="Le plus présent"
        subtitle={season}
        rows={matchesRows}
        meId={meId}
        accent="#003F6E"
        leaderBackground="#F2F7FC"
        emptyText="Aucun match joué pour l'instant cette saison."
      />
      <RankingCard
        icon="⭐"
        title="Top player"
        subtitle={rateNote}
        rows={rateRows}
        meId={meId}
        accent="#2E7D5B"
        leaderBackground="#EEF7F2"
        emptyText={`Personne n'a encore joué ${MIN_MATCHES_FOR_RATE} matchs cette saison.`}
      />
      <RankingCard
        icon="🐈‍⬛"
        title="Chat noir"
        subtitle={rateNote}
        rows={blackCatRows}
        order="asc"
        meId={meId}
        accent="#B23A2E"
        leaderBackground="#FBEFEE"
        emptyText={`Personne n'a encore joué ${MIN_MATCHES_FOR_RATE} matchs cette saison.`}
      />
    </div>
  )
}
