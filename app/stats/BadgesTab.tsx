'use client'

import { SkeletonList } from '@/app/components/SkeletonCard'

import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { effectiveIsAdmin } from '@/lib/viewRole'
import { useLeagueTeams } from '@/lib/useLeagueTeams'

const CLUB_BLUE = '#003F6E'

const BADGE_CATALOG = [
  { key: 'five_in_a_row', icon: '🔥', label: '5 à la suite', description: '5 victoires consécutives' },
  { key: 'cap_100', icon: '🥉', label: 'Cap des 100 buts', description: 'Première équipe à atteindre 100 buts sur la saison' },
  { key: 'cap_200', icon: '🥈', label: 'Cap des 200 buts', description: 'Première équipe à atteindre 200 buts sur la saison' },
  { key: 'cap_300', icon: '🥇', label: 'Cap des 300 buts', description: 'Première équipe à atteindre 300 buts sur la saison' },
  { key: 'black_streak', icon: '🤡', label: 'Série Noire', description: '5 défaites consécutives (ça arrive aux meilleurs)' },
]

type TeamKey = 'noir' | 'blanc'
type Player = { id: string; role: string; league_id: string }
type Result = { id: string; training_id: string; score_noir: number; score_blanc: number }
type Training = { id: string; date_time: string }
type Override = { id: string; badge_key: string; team: string; status: string }

export default function BadgesTab() {
  const supabase = createClient()
  const teams = useLeagueTeams()
  const [me, setMe] = useState<Player | null>(null)
  const [results, setResults] = useState<Result[]>([])
  const [trainings, setTrainings] = useState<Training[]>([])
  const [overrides, setOverrides] = useState<Override[]>([])
  const [loading, setLoading] = useState(true)

  const [selectedTeam, setSelectedTeam] = useState<TeamKey>('noir')
  const [selected, setSelected] = useState<{ badgeKey: string; team: TeamKey } | null>(null)
  const [statusInput, setStatusInput] = useState<'auto' | 'validé' | 'non_validé'>('auto')
  const [saving, setSaving] = useState(false)

  async function loadAll() {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return

    const [meResult, resultsResult] = await Promise.all([
      supabase.from('players').select('id, role, league_id').eq('auth_user_id', user.id).single(),
      supabase.from('results').select('id, training_id, score_noir, score_blanc'),
    ])

    const meData = meResult.data
    setMe(meData)
    setResults(resultsResult.data || [])

    const trainingIds = (resultsResult.data || []).map((r) => r.training_id)

    const [trainingsResult, overridesResult] = await Promise.all([
      trainingIds.length > 0
        ? supabase.from('trainings').select('id, date_time').in('id', trainingIds)
        : Promise.resolve({ data: [] }),
      meData
        ? supabase.from('badge_overrides').select('id, badge_key, team, status').eq('league_id', meData.league_id)
        : Promise.resolve({ data: [] }),
    ])

    setTrainings(trainingsResult.data || [])
    if (meData) setOverrides(overridesResult.data || [])

    setLoading(false)
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadAll()
  }, [])

  const isAdmin = effectiveIsAdmin(me?.role)

  const computed = useMemo(() => {
    const ordered = results
      .map((r) => ({ ...r, training: trainings.find((t) => t.id === r.training_id) }))
      .filter((r) => r.training)
      .sort((a, b) => new Date(a.training!.date_time).getTime() - new Date(b.training!.date_time).getTime())

    function outcome(r: typeof ordered[number], team: TeamKey) {
      const mine = team === 'noir' ? r.score_noir : r.score_blanc
      const other = team === 'noir' ? r.score_blanc : r.score_noir
      if (mine > other) return 'V'
      if (mine < other) return 'D'
      return 'N'
    }

    function maxStreak(team: TeamKey, outcomeLetter: 'V' | 'D') {
      let max = 0
      let current = 0
      ordered.forEach((r) => {
        if (outcome(r, team) === outcomeLetter) {
          current++
          max = Math.max(max, current)
        } else {
          current = 0
        }
      })
      return max
    }

    function totalGoals(team: TeamKey) {
      return ordered.reduce((sum, r) => sum + (team === 'noir' ? r.score_noir : r.score_blanc), 0)
    }

    function firstToReach(threshold: number): TeamKey | null {
      let cumNoir = 0
      let cumBlanc = 0
      for (const r of ordered) {
        cumNoir += r.score_noir
        cumBlanc += r.score_blanc
        const noirReached = cumNoir >= threshold
        const blancReached = cumBlanc >= threshold
        if (noirReached && !blancReached) return 'noir'
        if (blancReached && !noirReached) return 'blanc'
        if (noirReached && blancReached) {
          return r.score_noir >= r.score_blanc ? 'noir' : 'blanc'
        }
      }
      return null
    }

    const cap100Team = firstToReach(100)
    const cap200Team = firstToReach(200)
    const cap300Team = firstToReach(300)

    const statusFor = (team: TeamKey): Record<string, boolean> => ({
      five_in_a_row: maxStreak(team, 'V') >= 5,
      black_streak: maxStreak(team, 'D') >= 5,
      cap_100: cap100Team === team,
      cap_200: cap200Team === team,
      cap_300: cap300Team === team,
    })

    const autoStatus: Record<TeamKey, Record<string, boolean>> = {
      noir: statusFor('noir'),
      blanc: statusFor('blanc'),
    }

    return { autoStatus, totalGoalsNoir: totalGoals('noir'), totalGoalsBlanc: totalGoals('blanc') }
  }, [results, trainings])

  function getOverride(badgeKey: string, team: string) {
    return overrides.find((o) => o.badge_key === badgeKey && o.team === team)
  }

  function isUnlocked(badgeKey: string, team: TeamKey) {
    const override = getOverride(badgeKey, team)
    if (override?.status === 'validé') return true
    if (override?.status === 'non_validé') return false
    return computed.autoStatus[team][badgeKey]
  }

  function openEditor(badgeKey: string, team: TeamKey) {
    const override = getOverride(badgeKey, team)
    setStatusInput(override?.status === 'validé' || override?.status === 'non_validé' ? override.status : 'auto')
    setSelected({ badgeKey, team })
  }

  async function handleSaveBadge() {
    if (!selected) return
    setSaving(true)
    const existing = getOverride(selected.badgeKey, selected.team)

    if (statusInput === 'auto') {
      if (existing) await supabase.from('badge_overrides').delete().eq('id', existing.id)
    } else if (existing) {
      await supabase.from('badge_overrides').update({
        status: statusInput,
        points: null,
        updated_at: new Date().toISOString(),
      }).eq('id', existing.id)
    } else {
      await supabase.from('badge_overrides').insert({
        league_id: me?.league_id,
        badge_key: selected.badgeKey,
        team: selected.team,
        status: statusInput,
        points: null,
        updated_at: new Date().toISOString(),
      })
    }
    setSaving(false)
    setSelected(null)
    loadAll()
  }

  if (loading) return <SkeletonList count={3} lines={2} />

  const selectedBadge = selected ? BADGE_CATALOG.find((b) => b.key === selected.badgeKey) : null

  return (
    <>
      <h2 style={{ fontSize: 18, margin: '0 0 12px' }}>🏅 Badges de la saison</h2>
      <p style={{ fontSize: 13, color: '#666', marginBottom: 16 }}>
        Débloqués automatiquement dès qu&apos;une équipe remplit la condition.
      </p>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <button
          onClick={() => setSelectedTeam('noir')}
          className={selectedTeam === 'noir' ? 'blm-pill-active' : 'blm-pill'}
          style={{ flex: 1, justifyContent: 'center', fontWeight: 'bold' }}
        >
          {teams.noirName.toUpperCase()}
        </button>
        <button
          onClick={() => setSelectedTeam('blanc')}
          className={selectedTeam === 'blanc' ? 'blm-pill-active' : 'blm-pill'}
          style={{ flex: 1, justifyContent: 'center', fontWeight: 'bold' }}
        >
          {teams.blancName.toUpperCase()}
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 24 }}>
        {BADGE_CATALOG.map((b) => {
          const unlocked = isUnlocked(b.key, selectedTeam)
          return (
            <div
              key={b.key}
              className="blm-card"
              style={{
                textAlign: 'center',
                position: 'relative',
                borderRadius: 16,
                border: unlocked ? '2px solid #2E7D5B' : undefined,
                boxShadow: unlocked ? '0 0 0 3px rgba(46,125,91,0.12)' : undefined,
              }}
            >
              {unlocked && (
                <div
                  style={{
                    position: 'absolute',
                    top: -8,
                    right: -8,
                    width: 22,
                    height: 22,
                    borderRadius: '50%',
                    background: '#2E7D5B',
                    color: '#fff',
                    fontSize: 12,
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.25)',
                  }}
                >
                  ✓
                </div>
              )}
              <div
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: 14,
                  background: unlocked ? '#EAF2FB' : '#F2F2F2',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 28,
                  margin: '0 auto 10px',
                  filter: unlocked ? 'none' : 'grayscale(1)',
                  opacity: unlocked ? 1 : 0.6,
                }}
              >
                {b.icon}
              </div>
              <div style={{ fontWeight: 'bold', fontSize: 15 }}>{b.label}</div>
              <div style={{ fontSize: 13, color: '#666', margin: '4px 0 10px' }}>{b.description}</div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                {unlocked ? (
                  <span style={{ fontWeight: 'bold', color: CLUB_BLUE, fontSize: 13 }}>Débloqué</span>
                ) : (
                  <span style={{ fontSize: 12, color: '#999' }}>Non débloqué</span>
                )}
                {isAdmin && (
                  <button
                    onClick={() => openEditor(b.key, selectedTeam)}
                    style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: 14, padding: 0 }}
                    aria-label="Modifier le badge"
                  >
                    ✏️
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>

      <p style={{ fontSize: 12, color: '#999', marginTop: 8 }}>
        Buts marqués cette saison — {teams.noirName} : {computed.totalGoalsNoir} · {teams.blancName} : {computed.totalGoalsBlanc}
      </p>

      {selected && selectedBadge && (
        <div
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200, padding: 16,
          }}
          onClick={() => setSelected(null)}
        >
          <div className="blm-card" style={{ maxWidth: 420, width: '100%' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <div style={{ width: 48, height: 48, borderRadius: 12, background: '#EAF2FB', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 24 }}>
                  {selectedBadge.icon}
                </div>
                <div>
                  <div style={{ fontWeight: 'bold', fontSize: 18 }}>Modifier le badge</div>
                  <div style={{ fontSize: 13, color: '#666' }}>
                    {selectedBadge.label} — {selected.team === 'noir' ? teams.noirName : teams.blancName}
                  </div>
                </div>
              </div>
              <button
                onClick={() => setSelected(null)}
                style={{ border: '1px solid #ddd', borderRadius: '50%', width: 32, height: 32, background: '#fff', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <hr style={{ border: 'none', borderTop: '1px solid #eee', margin: '12px 0' }} />

            <div style={{ fontSize: 12, color: '#999', fontWeight: 'bold', marginBottom: 6 }}>
              STATUT POUR {(selected.team === 'noir' ? teams.noirName : teams.blancName).toUpperCase()}
            </div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 20 }}>
              <button
                onClick={() => setStatusInput('auto')}
                className={statusInput === 'auto' ? 'blm-pill-active' : 'blm-pill'}
                style={{ flex: 1, justifyContent: 'center', flexDirection: 'column', padding: '10px 8px' }}
              >
                <span>🔄 Auto</span>
                <span style={{ fontSize: 11 }}>
                  ({computed.autoStatus[selected.team][selected.badgeKey] ? 'validé' : 'non validé'})
                </span>
              </button>
              <button
                onClick={() => setStatusInput('validé')}
                className={statusInput === 'validé' ? 'blm-pill-active' : 'blm-pill'}
                style={{ flex: 1, justifyContent: 'center' }}
              >
                ✅ Validé
              </button>
              <button
                onClick={() => setStatusInput('non_validé')}
                className={statusInput === 'non_validé' ? 'blm-pill-active' : 'blm-pill'}
                style={{ flex: 1, justifyContent: 'center' }}
              >
                🚫 Non validé
              </button>
            </div>

            <div style={{ display: 'flex', gap: 12 }}>
              <button onClick={() => setSelected(null)} className="blm-pill" style={{ flex: 1, justifyContent: 'center' }}>
                Annuler
              </button>
              <button onClick={handleSaveBadge} disabled={saving} className="blm-btn-primary" style={{ flex: 1 }}>
                {saving ? '...' : '✓ Enregistrer'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
