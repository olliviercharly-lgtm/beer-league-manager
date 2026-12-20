'use client'

import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useLeagueTeams, getContrastText } from '@/lib/useLeagueTeams'
import { loadDrafts, startedDraftsByTraining, teamsForMatch, type Draft } from '@/lib/drafts'
import { useGameNumbers } from '@/lib/useGameNumbers'
import NavBar from '@/app/components/NavBar'
import { SkeletonList } from '@/app/components/SkeletonCard'
import MatchModal from './MatchModal'
import { effectiveIsAdmin } from '@/lib/viewRole'

const CLUB_BLUE = '#003F6E'

type Player = { id: string; role: string }
type Training = { id: string; date_time: string; location: string }
type Result = { id: string; training_id: string; score_noir: number; score_blanc: number }
type Highlight = { id: string; result_id: string; text: string; position: number }

export default function ResultatsPage() {
  const supabase = createClient()
  const teams = useLeagueTeams()
  const gameNumbers = useGameNumbers()
  const [me, setMe] = useState<Player | null>(null)
  const [pastTrainings, setPastTrainings] = useState<Training[]>([])
  const [results, setResults] = useState<Result[]>([])
  const [highlights, setHighlights] = useState<Highlight[]>([])
  const [loading, setLoading] = useState(true)
  const [activeTrainingId, setActiveTrainingId] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [firstNames, setFirstNames] = useState<Record<string, string>>({})

  async function loadAll() {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return

    const [meResult, trainingsResult] = await Promise.all([
      supabase.from('players').select('id, role').eq('auth_user_id', user.id).single(),
      supabase.from('trainings').select('id, date_time, location').lt('date_time', new Date().toISOString()).order('date_time', { ascending: false }),
    ])

    setMe(meResult.data)
    setPastTrainings(trainingsResult.data || [])

    const trainingIds = (trainingsResult.data || []).map((t) => t.id)
    const draftList = await loadDrafts(supabase, trainingIds)
    setDrafts(draftList)
    const captainIds = draftList.flatMap((d) => [d.captain_a, d.captain_b]).filter((id): id is string => !!id)
    if (captainIds.length > 0) {
      const { data: captains } = await supabase.from('players').select('id, first_name').in('id', captainIds)
      const names: Record<string, string> = {}
      ;(captains || []).forEach((c: { id: string; first_name: string }) => { names[c.id] = c.first_name })
      setFirstNames(names)
    }
    if (trainingIds.length > 0) {
      const { data: resultsData } = await supabase
        .from('results')
        .select('id, training_id, score_noir, score_blanc')
        .in('training_id', trainingIds)
      setResults(resultsData || [])

      const resultIds = (resultsData || []).map((r) => r.id)
      if (resultIds.length > 0) {
        const { data: highlightsData } = await supabase
          .from('highlights')
          .select('id, result_id, text, position')
          .in('result_id', resultIds)
          .order('position', { ascending: true })
        setHighlights(highlightsData || [])
      } else {
        setHighlights([])
      }
    } else {
      setResults([])
      setHighlights([])
    }

    setLoading(false)
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadAll()
  }, [])

  const trainingsWithoutResult = useMemo(
    () => pastTrainings.filter((t) => !results.some((r) => r.training_id === t.id)),
    [pastTrainings, results]
  )

  const isAdmin = effectiveIsAdmin(me?.role)

  const draftsByTraining = useMemo(() => startedDraftsByTraining(drafts), [drafts])
  const matchTeams = (trainingId: string) =>
    teamsForMatch(teams, draftsByTraining[trainingId], (id) => (id ? firstNames[id] ?? null : null))

  const seasonStats = useMemo(() => {
    let winsNoir = 0
    let winsBlanc = 0
    let goalsNoir = 0
    let goalsBlanc = 0

    const orderedResults = [...results]
      .map((r) => ({ ...r, training: pastTrainings.find((t) => t.id === r.training_id) }))
      .filter((r) => r.training)
      // Les matchs draftés n'opposent pas les équipes habituelles : ils ne comptent pas dans leur bilan
      .filter((r) => !draftsByTraining[r.training_id])
      .sort((a, b) => new Date(a.training!.date_time).getTime() - new Date(b.training!.date_time).getTime())

    orderedResults.forEach((r) => {
      goalsNoir += r.score_noir
      goalsBlanc += r.score_blanc
      if (r.score_noir > r.score_blanc) winsNoir++
      else if (r.score_blanc > r.score_noir) winsBlanc++
    })

    const formeNoir = orderedResults.slice(-5).map((r) =>
      r.score_noir > r.score_blanc ? 'V' : r.score_noir < r.score_blanc ? 'D' : 'N'
    )
    const formeBlanc = orderedResults.slice(-5).map((r) =>
      r.score_blanc > r.score_noir ? 'V' : r.score_blanc < r.score_noir ? 'D' : 'N'
    )

    const totalMatches = winsNoir + winsBlanc || 1
    const pctNoir = Math.round((winsNoir / totalMatches) * 100)

    return { winsNoir, winsBlanc, goalsNoir, goalsBlanc, formeNoir, formeBlanc, pctNoir }
  }, [results, pastTrainings, draftsByTraining])

  async function handleDeleteResult(id: string) {
    if (!confirm('Supprimer ce résultat ? Cette action est irréversible.')) return
    await supabase.from('result_challenges').delete().eq('result_id', id)
    await supabase.from('highlights').delete().eq('result_id', id)
    await supabase.from('results').delete().eq('id', id)
    loadAll()
  }

  if (loading) {
    return (
      <div>
        <NavBar />
        <div style={{ maxWidth: 720, margin: '32px auto 40px', fontFamily: 'sans-serif', padding: '0 16px' }}>
          <SkeletonList count={3} lines={3} />
        </div>
      </div>
    )
  }

  const formeColor = (r: string) => (r === 'V' ? '#2E7D5B' : r === 'D' ? '#B23A2E' : '#999')

  const activeTraining = pastTrainings.find((t) => t.id === activeTrainingId) || null
  const activeResult = activeTraining ? results.find((r) => r.training_id === activeTraining.id) || null : null
  const activeHighlights = activeResult ? highlights.filter((h) => h.result_id === activeResult.id) : []

  return (
    <div>
      <NavBar />
      <div style={{ maxWidth: 700, margin: '40px auto', fontFamily: 'sans-serif', padding: '0 16px' }}>
        {results.length > 0 && (
          <div className="blm-card" style={{ marginBottom: 24 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, marginBottom: 6 }}>
              <span>{teams.noirName} — {seasonStats.winsNoir} victoire(s) ({seasonStats.goalsNoir}b)</span>
              <span>{teams.blancName} — {seasonStats.winsBlanc} victoire(s) ({seasonStats.goalsBlanc}b)</span>
            </div>
            <div style={{ display: 'flex', height: 10, borderRadius: 6, overflow: 'hidden', marginBottom: 16, border: '1px solid rgba(0,0,0,0.1)' }}>
              <div style={{ width: `${seasonStats.pctNoir}%`, background: teams.noirColor }} />
              <div style={{ width: `${100 - seasonStats.pctNoir}%`, background: teams.blancColor }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <div>
                <span style={{ fontSize: 13, color: '#666' }}>Forme {teams.noirName} : </span>
                {seasonStats.formeNoir.map((r, i) => (
                  <span key={i} style={{ display: 'inline-block', width: 10, height: 10, borderRadius: '50%', background: formeColor(r), marginLeft: 4 }} />
                ))}
              </div>
              <div>
                <span style={{ fontSize: 13, color: '#666' }}>Forme {teams.blancName} : </span>
                {seasonStats.formeBlanc.map((r, i) => (
                  <span key={i} style={{ display: 'inline-block', width: 10, height: 10, borderRadius: '50%', background: formeColor(r), marginLeft: 4 }} />
                ))}
              </div>
            </div>
          </div>
        )}

        {isAdmin && trainingsWithoutResult.length > 0 && (
          <div style={{ marginBottom: 24 }}>
            {trainingsWithoutResult.map((t) => (
              <div key={t.id} className="blm-card" style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 13, color: '#666', marginBottom: 10 }}>
                  {gameNumbers[t.id] && <strong style={{ color: CLUB_BLUE }}>Match #{gameNumbers[t.id]}</strong>}
                  {gameNumbers[t.id] ? ' · ' : ''}
                  {new Date(t.date_time).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} · {t.location}
                </div>
                <button
                  onClick={() => setActiveTrainingId(t.id)}
                  className="blm-btn-primary"
                  style={{ width: '100%' }}
                >
                  🏆 Feuille de Match &amp; Résultats
                </button>
              </div>
            ))}
          </div>
        )}

        {results.length === 0 && <p>Aucun résultat enregistré pour le moment.</p>}

        {pastTrainings
          .filter((t) => results.some((r) => r.training_id === t.id))
          .map((training) => {
            const result = results.find((r) => r.training_id === training.id)!
            const matchHighlights = highlights.filter((h) => h.result_id === result.id)
            const mt = matchTeams(training.id)

            return (
              <div
                key={training.id}
                className="blm-card"
                style={{ marginBottom: 16, borderTop: `4px solid ${CLUB_BLUE}`, paddingTop: 14 }}
              >
                <div style={{ fontSize: 13, color: '#666', marginBottom: 10 }}>
                  {gameNumbers[training.id] && <strong style={{ color: CLUB_BLUE }}>Match #{gameNumbers[training.id]}</strong>}
                  {gameNumbers[training.id] ? ' · ' : ''}
                  {new Date(training.date_time).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} · {training.location}
                  {mt.drafted && <span style={{ marginLeft: 6, fontWeight: 600, color: CLUB_BLUE }}>· 🎲 Draft</span>}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                  <div style={{ flex: 1, textAlign: 'center', padding: '10px 0', borderRadius: 8, background: mt.noirColor, color: getContrastText(mt.noirColor) }}>
                    <div style={{ fontSize: 22, fontWeight: 700 }}>{result.score_noir}</div>
                    <div style={{ fontSize: 11, letterSpacing: 0.5, opacity: 0.8 }}>{mt.noirName.toUpperCase()}</div>
                  </div>
                  <span style={{ color: '#999', fontSize: 13 }}>vs</span>
                  <div style={{ flex: 1, textAlign: 'center', padding: '10px 0', borderRadius: 8, background: mt.blancColor, color: getContrastText(mt.blancColor), border: '1px solid rgba(0,0,0,0.15)' }}>
                    <div style={{ fontSize: 22, fontWeight: 700 }}>{result.score_blanc}</div>
                    <div style={{ fontSize: 11, letterSpacing: 0.5, opacity: 0.6 }}>{mt.blancName.toUpperCase()}</div>
                  </div>
                </div>

                {matchHighlights.length > 0 && (
                  <div style={{ fontSize: 15, color: '#1A1A1A', lineHeight: 1.6, marginBottom: 0 }}>
                    {matchHighlights.map((h) => (
                      <div key={h.id} style={{ marginBottom: 8 }}>• {h.text}</div>
                    ))}
                  </div>
                )}

                {isAdmin && (
                  <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
                    <button
                      onClick={() => setActiveTrainingId(training.id)}
                      className="blm-pill"
                      style={{ flex: 1, justifyContent: 'center' }}
                    >
                      🏆 Feuille de Match &amp; Résultats
                    </button>
                    <button
                      onClick={() => handleDeleteResult(result.id)}
                      style={{ background: 'none', border: 'none', color: '#B23A2E', cursor: 'pointer', fontSize: 12 }}
                    >
                      🗑️ Supprimer
                    </button>
                  </div>
                )}
              </div>
            )
          })}
      </div>

      {activeTraining && (
        <MatchModal
          training={activeTraining}
          result={activeResult}
          highlights={activeHighlights}
          teamsOverride={matchTeams(activeTraining.id)}
          onClose={() => setActiveTrainingId(null)}
          onSaved={loadAll}
        />
      )}
    </div>
  )
}
