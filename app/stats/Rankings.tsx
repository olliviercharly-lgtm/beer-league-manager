'use client'

import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { SkeletonList } from '@/app/components/SkeletonCard'
import { loadBeerCounts, packsLabel, seasonLabel, seasonStart } from '@/lib/beerStats'
import RankingCard, { type RankingRow } from './RankingCard'
import { loadDrafts, startedDraftsByTraining } from '@/lib/drafts'

// Nombre minimum de matchs joués pour entrer dans les classements au taux de victoire
// (évite qu'un joueur à 1 match / 1 victoire soit "Top player" avec 100 %)
const MIN_MATCHES_FOR_RATE = 3
type TeamKey = 'noir' | 'blanc'
type Player = { id: string; first_name: string; last_name: string; team: string; position: string | null }
type AttendanceRow = { player_id: string; training_id: string; status: string; team: string | null; forfait_reason?: string | null }
type Training = { id: string; date_time: string }
type ResultRow = { training_id: string; score_noir: number; score_blanc: number }

export default function Rankings() {
  const supabase = createClient()
  const [meId, setMeId] = useState<string | null>(null)
  const [players, setPlayers] = useState<Player[]>([])
  const [attendance, setAttendance] = useState<AttendanceRow[]>([])
  const [trainings, setTrainings] = useState<Training[]>([])
  const [results, setResults] = useState<ResultRow[]>([])
  const [beerCounts, setBeerCounts] = useState<Record<string, number>>({})
  const [draftedIds, setDraftedIds] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function load() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      const now = new Date()
      const [meRes, playersRes, trainingsRes, beerRes] = await Promise.all([
        supabase.from('players').select('id').eq('auth_user_id', user.id).single(),
        supabase.from('players').select('id, first_name, last_name, team, position'),
        supabase
          .from('trainings')
          .select('id, date_time')
          .gte('date_time', seasonStart(now).toISOString())
          .lt('date_time', now.toISOString()),
        loadBeerCounts(supabase),
      ])
      const seasonTrainings = (trainingsRes.data || []) as Training[]
      const ids = seasonTrainings.map((t) => t.id)

      let attendanceRows: AttendanceRow[] = []
      let resultRows: ResultRow[] = []
      if (ids.length > 0) {
        const [attRes, resRes] = await Promise.all([
          supabase
            .from('attendance')
            .select('player_id, training_id, status, team, forfait_reason')
            .in('training_id', ids)
            .in('status', ['present', 'forfait']),
          supabase.from('results').select('training_id, score_noir, score_blanc').in('training_id', ids),
        ])
        // Colonne forfait_reason absente : on recharge sans elle plutôt que de casser la page
        if (attRes.error) {
          const fallback = await supabase
            .from('attendance')
            .select('player_id, training_id, status, team')
            .in('training_id', ids)
            .in('status', ['present', 'forfait'])
          attendanceRows = (fallback.data || []) as AttendanceRow[]
        } else {
          attendanceRows = (attRes.data || []) as AttendanceRow[]
        }
        resultRows = (resRes.data || []) as ResultRow[]
      }

      setMeId(meRes.data?.id ?? null)
      setPlayers(playersRes.data || [])
      setTrainings(seasonTrainings)
      setAttendance(attendanceRows)
      setResults(resultRows)
      setBeerCounts(beerRes)
      setDraftedIds(new Set(Object.keys(startedDraftsByTraining(await loadDrafts(supabase, ids)))))
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const computed = useMemo(() => {
    const playerById: Record<string, Player> = {}
    players.forEach((p) => { playerById[p.id] = p })
    const resultsByTraining: Record<string, ResultRow> = {}
    results.forEach((r) => { resultsByTraining[r.training_id] = r })
    const trainingDate: Record<string, number> = {}
    trainings.forEach((t) => { trainingDate[t.id] = new Date(t.date_time).getTime() })

    // Par joueur : matchs, victoires, +/- et matchs joués dans l'autre équipe.
    // Un match compte quand le joueur était présent et que la feuille de match a été saisie.
    const stats: Record<string, { matches: number; wins: number; plusMinus: number; transfers: number }> = {}
    // Forfaits sur la saison, avec l'excuse la plus récente
    const forfaits: Record<string, { count: number; lastReason: string | null; lastDate: number }> = {}

    attendance.forEach((a) => {
      const player = playerById[a.player_id]
      if (!player) return

      if (a.status === 'forfait') {
        const f = forfaits[a.player_id] || { count: 0, lastReason: null, lastDate: 0 }
        f.count += 1
        const date = trainingDate[a.training_id] || 0
        const reason = a.forfait_reason?.trim()
        if (reason && date >= f.lastDate) {
          f.lastReason = reason
          f.lastDate = date
        }
        forfaits[a.player_id] = f
        return
      }

      const result = resultsByTraining[a.training_id]
      if (!result) return
      const team: TeamKey = (a.team ?? player.team) === 'blanc' ? 'blanc' : 'noir'
      const mine = team === 'noir' ? result.score_noir : result.score_blanc
      const other = team === 'noir' ? result.score_blanc : result.score_noir

      const s = stats[a.player_id] || { matches: 0, wins: 0, plusMinus: 0, transfers: 0 }
      s.matches += 1
      if (mine > other) s.wins += 1
      s.plusMinus += mine - other
      // Un match drafté n'est pas un transfert : l'équipe y est choisie par les capitaines
      if (a.team && a.team !== player.team && !draftedIds.has(a.training_id)) s.transfers += 1
      stats[a.player_id] = s
    })

    return { playerById, stats, forfaits }
  }, [players, attendance, results, trainings, draftedIds])

  if (loading) return <SkeletonList count={3} lines={2} />

  const { stats, forfaits } = computed
  const nameOf = (p: Player) => `${p.first_name} ${p.last_name}`
  const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`

  const beerRows: RankingRow[] = players
    .filter((p) => (beerCounts[p.id] || 0) > 0)
    .map((p) => ({ playerId: p.id, name: nameOf(p), value: beerCounts[p.id], label: packsLabel(beerCounts[p.id]) }))

  const played = players.filter((p) => (stats[p.id]?.matches || 0) > 0)

  const matchesRows: RankingRow[] = played.map((p) => ({
    playerId: p.id, name: nameOf(p), value: stats[p.id].matches, label: plural(stats[p.id].matches, 'match'),
  }))

  const rated = played.filter((p) => stats[p.id].matches >= MIN_MATCHES_FOR_RATE)
  const pctOf = (id: string) => Math.round((stats[id].wins / stats[id].matches) * 100)

  // À taux égal, celui qui a joué le plus de matchs passe devant
  const rateRows: RankingRow[] = rated.map((p) => ({
    playerId: p.id,
    name: nameOf(p),
    value: pctOf(p.id) + stats[p.id].matches / 10000,
    label: `${pctOf(p.id)} %`,
    detail: `${stats[p.id].wins} V / ${plural(stats[p.id].matches, 'match')}`,
  }))

  const blackCatRows: RankingRow[] = rated.map((p) => ({
    playerId: p.id,
    name: nameOf(p),
    value: pctOf(p.id) - stats[p.id].matches / 10000,
    label: `${pctOf(p.id)} %`,
    detail: `${stats[p.id].wins} V / ${plural(stats[p.id].matches, 'match')}`,
  }))

  const plusMinusRows: RankingRow[] = played.map((p) => {
    const pm = stats[p.id].plusMinus
    return {
      playerId: p.id,
      name: nameOf(p),
      value: pm,
      label: pm > 0 ? `+${pm}` : `${pm}`,
      detail: plural(stats[p.id].matches, 'match'),
    }
  })

  // Les gardiens ne sont pas classés au Fantôme de la Patinoire
  const forfaitRows: RankingRow[] = players
    .filter((p) => p.position !== 'gardien' && (forfaits[p.id]?.count || 0) > 0)
    .map((p) => {
      const f = forfaits[p.id]
      return {
        playerId: p.id,
        name: nameOf(p),
        value: f.count,
        label: plural(f.count, 'forfait'),
        detail: f.lastReason ? `« ${f.lastReason} »` : undefined,
      }
    })

  const mercenaryRows: RankingRow[] = played
    .filter((p) => stats[p.id].transfers > 0)
    .map((p) => ({
      playerId: p.id,
      name: nameOf(p),
      value: stats[p.id].transfers,
      label: plural(stats[p.id].transfers, 'transfert'),
      detail: `sur ${plural(stats[p.id].matches, 'match')}`,
    }))

  const season = `Saison ${seasonLabel()}`
  const rateNote = `${season} · min. ${MIN_MATCHES_FOR_RATE} matchs`
  const notEnough = `Personne n'a encore joué ${MIN_MATCHES_FOR_RATE} matchs cette saison.`

  return (
    <div style={{ marginBottom: 32 }}>
      <RankingCard
        icon="🍺" title="Les mécènes de la saison" subtitle={season} rows={beerRows} meId={meId}
        emptyText="Aucun pack ramené pour l'instant cette saison. Le premier mécène entrera dans la légende."
      />
      <RankingCard
        icon="🏒" title="Le Pilier de Vestiaire" subtitle={`${season} · le plus de matchs joués`} rows={matchesRows} meId={meId}
        accent="#003F6E" leaderBackground="#F2F7FC"
        emptyText="Aucun match joué pour l'instant cette saison."
      />
      <RankingCard
        icon="⭐" title="Le Gretzky du Dimanche" subtitle={`${rateNote} · meilleur % de victoires`} rows={rateRows} meId={meId}
        accent="#2E7D5B" leaderBackground="#EEF7F2" emptyText={notEnough}
      />
      <RankingCard
        icon="🐈‍⬛" title="Chat noir" subtitle={rateNote} rows={blackCatRows} order="asc" meId={meId}
        accent="#B23A2E" leaderBackground="#FBEFEE" emptyText={notEnough}
      />
      <RankingCard
        icon="➕" title="Le Différentiel" subtitle={`${season} · +/- : buts pour − buts contre`} rows={plusMinusRows} meId={meId}
        accent="#003F6E" leaderBackground="#F2F7FC"
        emptyText="Aucun match joué pour l'instant cette saison."
      />
      <RankingCard
        icon="🧳" title="Le mercenaire" subtitle={`${season} · matchs joués dans l'autre équipe`} rows={mercenaryRows} meId={meId}
        accent="#8A6D1A" leaderBackground="#FFF8E6"
        emptyText="Aucun transfert pour l'instant : tout le monde est resté fidèle à son maillot."
      />
      <RankingCard
        icon="🤒" title="Le Fantôme de la Patinoire" subtitle={`${season} · le plus de forfaits (hors gardiens)`} rows={forfaitRows} meId={meId}
        accent="#B23A2E" leaderBackground="#FBEFEE"
        emptyText="Aucun forfait cette saison. Une équipe d'acier."
      />
    </div>
  )
}
