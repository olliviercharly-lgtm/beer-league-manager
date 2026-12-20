'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import NavBar from '@/app/components/NavBar'
import { SkeletonList } from '@/app/components/SkeletonCard'
import { createClient } from '@/lib/supabase/client'
import { effectiveIsAdmin } from '@/lib/viewRole'
import { getContrastText } from '@/lib/useLeagueTeams'
import {
  DRAFT_COLORS, draftErrorMessage, turnSide, type Draft, type DraftPick,
} from '@/lib/drafts'

const CLUB_BLUE = '#003F6E'
const REFRESH_MS = 2500

type Me = { id: string; first_name: string; position: string | null; role: string }
type Training = { id: string; date_time: string; location: string | null }
type Row = {
  player_id: string
  status: string
  team: string | null
  players: { first_name: string; last_name: string; position: string | null } | null
}

function positionLetter(pos: string | null | undefined) {
  if (pos === 'gardien') return 'G'
  if (pos === 'defenseur') return 'D'
  return 'A'
}

function DraftPageInner() {
  const supabase = createClient()
  const router = useRouter()
  const trainingId = useSearchParams().get('training')

  const [me, setMe] = useState<Me | null>(null)
  const [training, setTraining] = useState<Training | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [picks, setPicks] = useState<DraftPick[]>([])
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [nameInput, setNameInput] = useState('')
  const [colorInput, setColorInput] = useState('#003F6E')
  const [confirmCancel, setConfirmCancel] = useState(false)

  const load = useCallback(async () => {
    if (!trainingId) return
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(`/draft?training=${trainingId}`)}`)
      return
    }
    const [meRes, trainingRes, draftRes, rowsRes] = await Promise.all([
      supabase.from('players').select('id, first_name, position, role').eq('auth_user_id', user.id).single(),
      supabase.from('trainings').select('id, date_time, location').eq('id', trainingId).maybeSingle(),
      supabase
        .from('drafts')
        .select('id, training_id, status, captain_a, captain_b, name_a, name_b, color_a, color_b, first_pick')
        .eq('training_id', trainingId)
        .maybeSingle(),
      supabase
        .from('attendance')
        .select('player_id, status, team, players(first_name, last_name, position)')
        .eq('training_id', trainingId)
        .eq('status', 'present'),
    ])
    const d = (draftRes.data as Draft | null) ?? null
    let p: DraftPick[] = []
    if (d) {
      const picksRes = await supabase
        .from('draft_picks')
        .select('id, draft_id, player_id, side, pick_number')
        .eq('draft_id', d.id)
        .order('pick_number', { ascending: true })
      p = (picksRes.data || []) as DraftPick[]
    }
    setMe(meRes.data)
    setTraining(trainingRes.data)
    setDraft(d)
    setPicks(p)
    setRows((rowsRes.data as unknown as Row[]) || [])
    setLoading(false)
  }, [trainingId])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
    // Rafraîchissement régulier pour suivre les choix de l'autre capitaine en direct
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load()
    }, REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [load])

  async function call(fn: string, args: Record<string, unknown>) {
    setBusy(true)
    setError(null)
    const { error: rpcError } = await supabase.rpc(fn, args)
    setBusy(false)
    if (rpcError) {
      setError(draftErrorMessage(rpcError))
      return false
    }
    await load()
    return true
  }

  const nameOf = useCallback((playerId: string | null) => {
    const r = rows.find((x) => x.player_id === playerId)
    return r?.players ? `${r.players.first_name} ${r.players.last_name}` : '—'
  }, [rows])
  const firstNameOf = (playerId: string | null) => rows.find((x) => x.player_id === playerId)?.players?.first_name ?? null

  const view = useMemo(() => {
    if (!draft) return null
    const pickedIds = new Set(picks.map((p) => p.player_id))
    const goalies = rows.filter((r) => r.players?.position === 'gardien')
    const available = rows
      .filter((r) => r.players?.position !== 'gardien')
      .filter((r) => r.player_id !== draft.captain_a && r.player_id !== draft.captain_b && !pickedIds.has(r.player_id))
      .sort((a, b) => (a.players?.first_name ?? '').localeCompare(b.players?.first_name ?? ''))
    const turn = turnSide(draft, picks.length)
    const mySide: 'a' | 'b' | null = draft.captain_a === me?.id ? 'a' : draft.captain_b === me?.id ? 'b' : null
    return { goalies, available, turn, mySide }
  }, [draft, picks, rows, me])

  if (!trainingId) {
    return <p style={{ padding: 24 }}>Match introuvable.</p>
  }
  if (loading) {
    return (
      <div>
        <NavBar />
        <div style={{ maxWidth: 800, margin: '40px auto', padding: '0 16px' }}><SkeletonList count={3} lines={2} /></div>
      </div>
    )
  }

  const isAdmin = effectiveIsAdmin(me?.role)
  const myRow = rows.find((r) => r.player_id === me?.id)
  const canVolunteer = !!myRow && me?.position !== 'gardien'
  const dateLabel = training
    ? new Date(training.date_time).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
    : ''

  const sideInfo = (side: 'a' | 'b') => {
    if (!draft) return null
    const captain = side === 'a' ? draft.captain_a : draft.captain_b
    const customName = side === 'a' ? draft.name_a : draft.name_b
    const captainFirst = firstNameOf(captain)
    return {
      captain,
      name: customName || (captainFirst ? `Équipe ${captainFirst}` : side === 'a' ? 'Équipe A' : 'Équipe B'),
      color: side === 'a' ? draft.color_a : draft.color_b,
      team: side === 'a' ? 'noir' : 'blanc',
    }
  }

  function openEditor() {
    if (!draft || !view?.mySide) return
    const info = sideInfo(view.mySide)!
    setNameInput((view.mySide === 'a' ? draft.name_a : draft.name_b) ?? '')
    setColorInput(info.color)
    setEditing(true)
  }

  async function saveTeam() {
    const ok = await call('draft_set_team', { p_training: trainingId, p_name: nameInput, p_color: colorInput })
    if (ok) setEditing(false)
  }

  async function confirmPick() {
    if (!selected) return
    const ok = await call('draft_pick', { p_training: trainingId, p_player: selected })
    if (ok) setSelected(null)
  }

  // ------------------------------------------------------------------
  // Recrutement des capitaines
  // ------------------------------------------------------------------
  function renderRecruiting() {
    const captains = [draft?.captain_a ?? null, draft?.captain_b ?? null]
    const iAmCaptain = !!me && captains.includes(me.id)
    return (
      <div className="blm-card" style={{ marginBottom: 16 }}>
        <div style={{ fontWeight: 'bold', fontSize: 16, marginBottom: 6 }}>🎖️ Appel aux capitaines</div>
        <p style={{ fontSize: 14, color: '#555', margin: '0 0 14px' }}>
          Le draft démarre dès que deux joueurs présents se proposent comme capitaines.
          Les gardiens sont répartis d&apos;office, un de chaque côté.
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 14 }}>
          {captains.map((c, i) => (
            <div key={i} className="blm-subcard" style={{ textAlign: 'center', padding: '14px 10px' }}>
              <div style={{ fontSize: 12, color: '#888', marginBottom: 4 }}>Capitaine {i + 1}</div>
              <div style={{ fontWeight: 700, fontSize: 15, color: c ? '#1A1A1A' : '#AAA' }}>{c ? nameOf(c) : 'En attente…'}</div>
            </div>
          ))}
        </div>
        {iAmCaptain ? (
          <button className="blm-pill" style={{ width: '100%', justifyContent: 'center' }} disabled={busy}
            onClick={() => call('draft_withdraw', { p_training: trainingId })}>
            Je ne suis plus capitaine
          </button>
        ) : canVolunteer ? (
          <button className="blm-btn-primary" style={{ width: '100%' }} disabled={busy}
            onClick={() => call('draft_volunteer', { p_training: trainingId })}>
            🎖️ Je suis capitaine
          </button>
        ) : (
          <p style={{ fontSize: 13, color: '#888', margin: 0, textAlign: 'center' }}>
            {me?.position === 'gardien'
              ? 'Les gardiens ne peuvent pas être capitaines.'
              : 'Inscris-toi comme présent dans le Calendrier pour pouvoir être capitaine.'}
          </p>
        )}
      </div>
    )
  }

  // ------------------------------------------------------------------
  // Draft en cours
  // ------------------------------------------------------------------
  function renderTeam(side: 'a' | 'b') {
    if (!draft || !view) return null
    const info = sideInfo(side)!
    const teamGoalies = view.goalies.filter((g) => g.team === info.team)
    const teamPicks = picks.filter((p) => p.side === side)
    const isTurn = view.available.length > 0 && view.turn === side
    const isMine = view.mySide === side
    const textColor = getContrastText(info.color)
    return (
      <div className="blm-card" style={{ padding: 0, overflow: 'hidden', border: isTurn ? `2px solid ${CLUB_BLUE}` : undefined }}>
        <div style={{ background: info.color, color: textColor, padding: '12px 14px', borderBottom: '1px solid rgba(0,0,0,0.08)' }}>
          <div style={{ fontWeight: 800, fontSize: 16, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{info.name}</div>
          <div style={{ fontSize: 12, opacity: 0.85 }}>{isTurn ? '🎯 À son tour de choisir' : `${1 + teamPicks.length + teamGoalies.length} joueur${1 + teamPicks.length + teamGoalies.length > 1 ? 's' : ''}`}</div>
        </div>
        <div style={{ padding: '10px 14px' }}>
          <div style={{ fontSize: 14, padding: '4px 0', fontWeight: 700 }}>🎖️ {nameOf(info.captain)}</div>
          {teamGoalies.map((g) => (
            <div key={g.player_id} style={{ fontSize: 14, padding: '4px 0', color: '#555' }}>🧤 {nameOf(g.player_id)}</div>
          ))}
          {teamPicks.map((p) => (
            <div key={p.id} style={{ fontSize: 14, padding: '4px 0', display: 'flex', gap: 6 }}>
              <span style={{ color: '#AAA', width: 22 }}>#{p.pick_number}</span>
              <span>{nameOf(p.player_id)}</span>
            </div>
          ))}
          {isMine && (
            <button onClick={openEditor} style={{ marginTop: 8, background: 'none', border: 'none', padding: 0, color: CLUB_BLUE, fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>
              ✏️ Nom et maillot
            </button>
          )}
        </div>
      </div>
    )
  }

  function renderDrafting() {
    if (!draft || !view) return null
    const finished = view.available.length === 0
    const myTurn = !finished && view.mySide === view.turn
    const turnCaptain = view.turn === 'a' ? draft.captain_a : draft.captain_b
    const selectedRow = view.available.find((r) => r.player_id === selected)

    return (
      <>
        <div
          className="blm-card"
          style={{
            marginBottom: 16, textAlign: 'center', fontWeight: 700, fontSize: 15,
            background: finished ? '#EEF7F2' : myTurn ? '#EAF2FB' : '#fff',
          }}
        >
          {finished
            ? '✅ Draft terminé ! Rendez-vous sur la glace.'
            : myTurn
            ? '🎯 À toi de choisir !'
            : `⏳ ${firstNameOf(turnCaptain) ?? 'L\'autre capitaine'} réfléchit…`}
          {picks.length === 0 && !finished && (
            <div style={{ fontSize: 12, color: '#888', fontWeight: 400, marginTop: 4 }}>
              Tirage au sort : {sideInfo(draft.first_pick ?? 'a')!.name} choisit en premier. Ensuite, deux choix chacun à tour de rôle.
            </div>
          )}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 16 }}>
          {renderTeam('a')}
          {renderTeam('b')}
        </div>

        {!finished && (
          <div className="blm-card" style={{ marginBottom: 16 }}>
            <div style={{ fontWeight: 'bold', fontSize: 16, marginBottom: 10 }}>
              🏒 Joueurs disponibles ({view.available.length})
            </div>
            {view.available.map((r) => {
              const isSelected = selected === r.player_id
              return (
                <div
                  key={r.player_id}
                  onClick={() => myTurn && setSelected(isSelected ? null : r.player_id)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, padding: '10px 8px', borderRadius: 10,
                    cursor: myTurn ? 'pointer' : 'default',
                    background: isSelected ? '#EAF2FB' : 'transparent',
                    border: isSelected ? `1px solid ${CLUB_BLUE}` : '1px solid transparent',
                  }}
                >
                  <span style={{ width: 26, height: 26, borderRadius: '50%', background: '#F2F2F2', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700, color: '#555', flexShrink: 0 }}>
                    {positionLetter(r.players?.position)}
                  </span>
                  <span style={{ flex: 1, fontSize: 15 }}>{nameOf(r.player_id)}</span>
                  {myTurn && <span style={{ fontSize: 13, color: CLUB_BLUE, fontWeight: 600 }}>{isSelected ? '✓' : 'Choisir'}</span>}
                </div>
              )
            })}
          </div>
        )}

        {myTurn && selectedRow && (
          <div style={{ position: 'sticky', bottom: 12, zIndex: 10 }}>
            <button className="blm-btn-primary" style={{ width: '100%', padding: '14px', fontSize: 15, boxShadow: '0 4px 14px rgba(0,0,0,0.2)' }}
              disabled={busy} onClick={confirmPick}>
              {busy ? '…' : `Confirmer : ${nameOf(selectedRow.player_id)}`}
            </button>
          </div>
        )}
      </>
    )
  }

  return (
    <div>
      <NavBar />
      <div style={{ maxWidth: 800, margin: '24px auto 40px', fontFamily: 'sans-serif', padding: '0 16px' }}>
        <button onClick={() => router.push(`/calendar?training=${trainingId}`)}
          style={{ background: 'none', border: 'none', padding: 0, color: CLUB_BLUE, fontWeight: 600, fontSize: 13, cursor: 'pointer', marginBottom: 10 }}>
          ‹ Retour au calendrier
        </button>
        <h1 style={{ fontSize: 22, margin: '0 0 4px' }}>🎲 Draft du match</h1>
        <div style={{ fontSize: 13, color: '#777', marginBottom: 16, textTransform: 'capitalize' }}>
          {dateLabel}{training?.location ? ` · ${training.location}` : ''}
        </div>

        {error && <div className="blm-card" style={{ marginBottom: 16, color: '#B23A2E', fontSize: 14 }}>{error}</div>}

        {!draft || draft.status === 'recruiting' ? renderRecruiting() : renderDrafting()}

        {isAdmin && draft && (
          <div style={{ textAlign: 'center', marginTop: 24 }}>
            {confirmCancel ? (
              <div className="blm-card" style={{ fontSize: 14 }}>
                <p style={{ margin: '0 0 12px' }}>Annuler le draft ? Les équipes habituelles reprennent leur place pour ce match.</p>
                <div style={{ display: 'flex', gap: 10 }}>
                  <button className="blm-pill" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setConfirmCancel(false)}>Non</button>
                  <button className="blm-pill" style={{ flex: 1, justifyContent: 'center', borderColor: '#B23A2E', color: '#B23A2E' }} disabled={busy}
                    onClick={async () => { if (await call('draft_cancel', { p_training: trainingId })) setConfirmCancel(false) }}>
                    Oui, annuler
                  </button>
                </div>
              </div>
            ) : (
              <button onClick={() => setConfirmCancel(true)} style={{ background: 'none', border: 'none', color: '#B23A2E', fontSize: 13, cursor: 'pointer' }}>
                Annuler le draft (admin)
              </button>
            )}
          </div>
        )}
      </div>

      {editing && (
        <div
          onClick={() => setEditing(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 300, padding: 16 }}
        >
          <div className="blm-card" style={{ maxWidth: 420, width: '100%' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ fontWeight: 'bold', fontSize: 18, marginBottom: 14 }}>✏️ Ton équipe</div>
            <label style={{ fontSize: 12, color: '#888', fontWeight: 700 }}>NOM DE L&apos;ÉQUIPE</label>
            <input
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              maxLength={30}
              placeholder={`Équipe ${me?.first_name ?? ''}`}
              style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: '1px solid #ddd', fontSize: 15, margin: '6px 0 16px', boxSizing: 'border-box' }}
            />
            <label style={{ fontSize: 12, color: '#888', fontWeight: 700 }}>COULEUR DU MAILLOT</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, margin: '8px 0 20px' }}>
              {DRAFT_COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => setColorInput(c)}
                  aria-label={`Couleur ${c}`}
                  style={{
                    width: 34, height: 34, borderRadius: '50%', background: c, cursor: 'pointer',
                    border: colorInput === c ? `3px solid ${CLUB_BLUE}` : '1px solid rgba(0,0,0,0.2)',
                    boxShadow: colorInput === c ? '0 0 0 2px #fff inset' : undefined,
                  }}
                />
              ))}
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button className="blm-pill" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setEditing(false)}>Annuler</button>
              <button className="blm-btn-primary" style={{ flex: 1 }} disabled={busy} onClick={saveTeam}>
                {busy ? '…' : '✓ Enregistrer'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default function DraftPage() {
  return (
    <Suspense fallback={<div style={{ minHeight: '100vh' }} />}>
      <DraftPageInner />
    </Suspense>
  )
}
