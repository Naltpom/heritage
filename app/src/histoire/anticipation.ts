/*
 * LE GRAPHE ANTICIPÉ : sur un F5 de `/arbre`, la requête du graphe part avec celle de la
 * session, au lieu d'attendre qu'elle revienne.
 *
 * Relevé du 14/12/2026 : la requête du graphe partait ~1,4 s après le F5 — session, montage,
 * code de la page —, puis attendait ~500 ms le serveur. Rien de tout cela n'a besoin de la
 * réponse de la session : le cookie suffit au serveur pour savoir qui lit. Seul le CLIENT
 * a besoin de l'identité, pour choisir l'`ETag` gardé à présenter et le graphe qui va avec.
 *
 * D'où le pari : on présente l'`ETag` de l'en-tête gardé, quel qu'en soit le lecteur, et
 * on vérifie **après** que c'était le bon. {@link prendreLeGrapheAnticipe} ne rend la
 * réponse anticipée que si elle a été demandée exactement comme l'écran l'aurait demandée
 * lui-même — même identité, même `ETag` —, et pas trop vieille. Sinon elle est jetée, et
 * l'écran fait sa requête comme avant : le pari perdu coûte une requête, jamais un graphe
 * faux. (L'`ETag` du serveur porte le cercle, les demandes et le point de vue du lecteur :
 * un `304` ne valide jamais le graphe d'un autre ; on ne s'appuie pas que sur lui.)
 */
import { chargerGraphe, CLE_ETAG_GRAPHE, oublierEtag, retenirEtag, type Graphe, type ResultatRevalide } from '@/lib/api'
import { memoireDeLArbre, type MemoireDeLArbre } from './memoire'

/** Les adresses servies par `ArbreGroupesView` qui chargent le graphe du lecteur. */
const CHEMINS_DE_L_ARBRE = new Set(['/arbre', '/arbre-review'])

/** Au-delà, la réponse anticipée n'est plus « celle de ce chargement » : on la jette. */
export const FRAICHEUR_MS = 30_000

interface Anticipation {
  identite: string | null
  etag: string | null
  depuis: number
  /** Enveloppée : rendue telle quelle, une promesse serait aplatie par `await`. */
  reponse: { promesse: Promise<ResultatRevalide<Graphe>> }
}

let enVol: Promise<Anticipation | null> | null = null

interface Dependances {
  memoire?: Pick<MemoireDeLArbre, 'enteteGarde'>
  charger?: () => Promise<ResultatRevalide<Graphe>>
  maintenant?: () => number
}

/** À appeler au démarrage, avant d'attendre la session. Ne fait rien hors de l'arbre. */
export function anticiperLeGraphe(adresse: { pathname: string; search: string }, d: Dependances = {}): void {
  if (!CHEMINS_DE_L_ARBRE.has(adresse.pathname)) return
  // L'arbre vu depuis quelqu'un d'autre ne se garde pas et ne s'anticipe pas.
  if (new URLSearchParams(adresse.search).has('depuis')) return
  const memoire = d.memoire ?? memoireDeLArbre
  const charger = d.charger ?? (() => chargerGraphe())
  const maintenant = d.maintenant ?? (() => performance.now())
  enVol = (async (): Promise<Anticipation | null> => {
    const entete = await memoire.enteteGarde().catch(() => null)
    if (entete) retenirEtag(CLE_ETAG_GRAPHE, entete.etag)
    else oublierEtag(CLE_ETAG_GRAPHE)
    const promesse = charger()
    // Personne ne l'attendra peut-être (redirigé vers la connexion) : pas de rejet orphelin.
    promesse.catch(() => undefined)
    return { identite: entete?.identite ?? null, etag: entete?.etag ?? null, depuis: maintenant(), reponse: { promesse } }
  })().catch(() => null)
}

/**
 * La réponse anticipée, si elle vaut pour ce lecteur et cet `ETag` ; `null` sinon. Une
 * seule prise : la suivante (retour d'onglet, rafraîchissement) refait sa requête.
 */
export async function prendreLeGrapheAnticipe(
  identite: string,
  etag: string | null,
  maintenant: () => number = () => performance.now(),
): Promise<{ promesse: Promise<ResultatRevalide<Graphe>> } | null> {
  const attendue = enVol
  enVol = null
  if (!attendue) return null
  const a = await attendue
  if (!a || a.etag !== etag) return null
  // Sans `ETag` présenté, la réponse est le graphe entier du porteur du cookie : celui de
  // la session, quelle que soit l'identité gardée. Avec, il doit être celui de ce lecteur.
  if (a.etag !== null && a.identite !== identite) return null
  if (maintenant() - a.depuis > FRAICHEUR_MS) return null
  return a.reponse
}

/** Pour les tests. */
export function oublierLAnticipation(): void {
  enVol = null
}
