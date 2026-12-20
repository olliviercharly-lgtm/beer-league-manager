import type { createClient } from '@/lib/supabase/client'
import type { LeagueTeams } from '@/lib/useLeagueTeams'

/**
 * Draft : deux capitaines composent leur équipe le temps d'un match.
 * L'équipe du capitaine A occupe la place "noir", celle du capitaine B la place "blanc".
 */
export type Draft = {
  id: string
  training_id: string
  status: 'recruiting' | 'drafting'
  captain_a: string | null
  captain_b: string | null
  name_a: string | null
  name_b: string | null
  color_a: string
  color_b: string
  first_pick: 'a' | 'b' | null
}

export type DraftPick = { id: string; draft_id: string; player_id: string; side: 'a' | 'b'; pick_number: number }

export const DRAFT_COLORS = [
  '#141414', '#FFFFFF', '#003F6E', '#B23A2E', '#2E7D5B',
  '#C9A227', '#6B3FA0', '#3B6EA5', '#E0A83E', '#8A8A8A',
]

const DRAFT_COLUMNS = 'id, training_id, status, captain_a, captain_b, name_a, name_b, color_a, color_b, first_pick'

/** Drafts des matchs donnés (ou de toute la ligue). Renvoie [] si la table n'existe pas encore. */
export async function loadDrafts(supabase: ReturnType<typeof createClient>, trainingIds?: string[]): Promise<Draft[]> {
  if (trainingIds && trainingIds.length === 0) return []
  let query = supabase.from('drafts').select(DRAFT_COLUMNS)
  if (trainingIds) query = query.in('training_id', trainingIds)
  const { data, error } = await query
  if (error) return []
  return (data || []) as Draft[]
}

/** Drafts lancés (les deux capitaines sont désignés), indexés par match */
export function startedDraftsByTraining(drafts: Draft[]): Record<string, Draft> {
  const map: Record<string, Draft> = {}
  drafts.filter((d) => d.status === 'drafting').forEach((d) => { map[d.training_id] = d })
  return map
}

/** Côté qui doit choisir, d'après le nombre de choix déjà faits (draft serpent : A, B, B, A, A, B…) */
export function turnSide(draft: Draft, pickCount: number): 'a' | 'b' {
  const first = draft.first_pick ?? 'a'
  const second = first === 'a' ? 'b' : 'a'
  return Math.floor((pickCount + 1) / 2) % 2 === 0 ? first : second
}

/** Noms et couleurs à afficher pour un match : ceux du draft s'il y en a un, sinon ceux de la ligue */
export function teamsForMatch(
  teams: LeagueTeams,
  draft: Draft | undefined,
  captainName?: (playerId: string | null) => string | null,
): LeagueTeams & { drafted: boolean } {
  if (!draft || draft.status !== 'drafting') return { ...teams, drafted: false }
  const fallback = (id: string | null, def: string) => {
    const name = captainName?.(id)
    return name ? `Équipe ${name}` : def
  }
  return {
    noirName: draft.name_a || fallback(draft.captain_a, 'Équipe A'),
    blancName: draft.name_b || fallback(draft.captain_b, 'Équipe B'),
    noirColor: draft.color_a,
    blancColor: draft.color_b,
    drafted: true,
  }
}

/** Message d'erreur lisible à partir d'une erreur Supabase (fonctions du draft) */
export function draftErrorMessage(error: { message?: string } | null): string | null {
  if (!error) return null
  const msg = error.message || ''
  if (msg.includes('Could not find the function') || msg.includes('does not exist')) {
    return "Le module de draft n'est pas encore installé dans la base (script supabase/draft.sql)."
  }
  return msg || 'Une erreur est survenue.'
}
