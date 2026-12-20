'use client'

import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { SkeletonList } from '@/app/components/SkeletonCard'
import { useLeagueTeams } from '@/lib/useLeagueTeams'
import { seasonLabel, seasonStart } from '@/lib/beerStats'
import { loadDrafts, startedDraftsByTraining } from '@/lib/drafts'

type TeamKey = 'noir' | 'blanc'
type Training = { id: string; date_time: string }
type ResultRow = { training_id: string; score_noir: number; score_blanc: number }
type Match = ResultRow & { date: Date }

type TeamLine = { team: TeamKey; value: number; main: string; detail?: string }

function formatDate(d: Date) {
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
}

export default function TeamStats() {
  const supabase = createClient()
  const teams = useLeagueTeams()
  const [matches, setMatches] = useState<Match[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function load() {
      const now = new Date()
      const { data: trainings } = await supabase
        .from('trainings')
        .select('id, date_time')
        .gte('date_time', seasonStart(now).toISOString())
        .lt('date_time', now.toISOString())
      const list = (trainings || []) as Training[]
      const ids = list.map((t) => t.id)
      const { data: results } = ids.length > 0
        ? await supabase.from('results').select('training_id, score_noir, score_blanc').in('training_id', ids)
        : { data: [] as ResultRow[] }
      // Les matchs draftés n'opposent pas les équipes habituelles : exclus des stats d'équipes
      const drafted = startedDraftsByTraining(await loadDrafts(supabase, ids))
      const dateById: Record<string, Date> = {}
      list.forEach((t) => { dateById[t.id] = new Date(t.date_time) })
      setMatches(
        ((results || []) as ResultRow[])
          .filter((r) => dateById[r.training_id] && !drafted[r.training_id])
          .map((r) => ({ ...r, date: dateById[r.training_id] }))
          .sort((a, b) => a.date.getTime() - b.date.getTime())
      )
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const stats = useMemo(() => {
    const goals = (m: Match, team: TeamKey) => (team === 'noir' ? m.score_noir : m.score_blanc)
    const against = (m: Match, team: TeamKey) => (team === 'noir' ? m.score_blanc : m.score_noir)

    function biggestWin(team: TeamKey): TeamLine {
      let best: Match | null = null
      matches.forEach((m) => {
        const diff = goals(m, team) - against(m, team)
        if (diff <= 0) return
        if (!best || diff > goals(best, team) - against(best, team)) best = m
      })
      if (!best) return { team, value: 0, main: '—', detail: 'Aucune victoire' }
      const b = best as Match
      const diff = goals(b, team) - against(b, team)
      return {
        team,
        value: diff,
        main: `+${diff}`,
        detail: `${goals(b, team)}-${against(b, team)} le ${formatDate(b.date)}`,
      }
    }

    function streaks(team: TeamKey): TeamLine {
      let longest = 0
      let current = 0
      matches.forEach((m) => {
        if (goals(m, team) > against(m, team)) {
          current++
          longest = Math.max(longest, current)
        } else {
          current = 0
        }
      })
      return {
        team,
        value: longest,
        main: `${longest} V`,
        detail: current > 0 ? `Série en cours : ${current}` : 'Pas de série en cours',
      }
    }

    return {
      biggestWin: [biggestWin('noir'), biggestWin('blanc')],
      streak: [streaks('noir'), streaks('blanc')],
    }
  }, [matches])

  if (loading) return <SkeletonList count={2} lines={2} />

  const nameOf = (t: TeamKey) => (t === 'noir' ? teams.noirName : teams.blancName)
  const colorOf = (t: TeamKey) => (t === 'noir' ? teams.noirColor : teams.blancColor)

  function renderStatBlock(icon: string, title: string, lines: TeamLine[]) {
    const max = Math.max(...lines.map((l) => l.value))
    return (
      <div className="blm-card" style={{ marginBottom: 16 }}>
        <div style={{ fontWeight: 'bold', fontSize: 16, marginBottom: 10 }}>{icon} {title}</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          {lines.map((l) => {
            const leader = max > 0 && l.value === max
            return (
              <div
                key={l.team}
                style={{
                  borderRadius: 12, padding: '10px 12px',
                  background: leader ? '#F2F7FC' : '#FAFAFA',
                  border: leader ? '1px solid #CFE0F0' : '1px solid #EEE',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                  <span style={{ width: 12, height: 12, borderRadius: '50%', background: colorOf(l.team), border: '1px solid #1A1A1A', flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{nameOf(l.team)}</span>
                  {leader && <span style={{ marginLeft: 'auto' }}>🏆</span>}
                </div>
                <div style={{ fontSize: 24, fontWeight: 800, color: '#003F6E' }}>{l.main}</div>
                {l.detail && <div style={{ fontSize: 12, color: '#888' }}>{l.detail}</div>}
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <div style={{ marginBottom: 32 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap', margin: '0 0 12px' }}>
        <h2 style={{ fontSize: 18, margin: 0 }}>🏟️ Stats d&apos;équipes</h2>
        <div style={{ fontSize: 12, color: '#888' }}>Saison {seasonLabel()}</div>
      </div>
      {matches.length === 0 ? (
        <div className="blm-card" style={{ fontSize: 14, color: '#666' }}>
          Aucun résultat saisi pour l&apos;instant cette saison.
        </div>
      ) : (
        <>
          {renderStatBlock('💥', 'Plus large victoire', stats.biggestWin)}
          {renderStatBlock('🔥', 'Plus longue série de victoires', stats.streak)}
        </>
      )}
    </div>
  )
}
