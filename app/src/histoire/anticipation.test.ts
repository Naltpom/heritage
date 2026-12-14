import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Graphe, ResultatRevalide } from '@/lib/api'
import { etagConnu } from '@/lib/api'
import { anticiperLeGraphe, FRAICHEUR_MS, oublierLAnticipation, prendreLeGrapheAnticipe } from './anticipation'

const INCHANGE: ResultatRevalide<Graphe> = { statut: 'inchange' }
const ARBRE = { pathname: '/arbre', search: '' }

function dependances(entete: { identite: string; etag: string } | null, t = 0) {
  const charger = vi.fn(() => Promise.resolve(INCHANGE))
  return { charger, d: { memoire: { enteteGarde: () => Promise.resolve(entete) }, charger, maintenant: () => t } }
}

describe('le graphe anticipé au démarrage', () => {
  beforeEach(() => oublierLAnticipation())

  it('ne part que sur l’arbre du lecteur : ni ailleurs, ni avec `?depuis`', async () => {
    const { charger, d } = dependances({ identite: 'compte:1|voirComme:|par:', etag: '"e1"' })
    anticiperLeGraphe({ pathname: '/personnes/17', search: '' }, d)
    anticiperLeGraphe({ pathname: '/arbre', search: '?depuis=12' }, d)
    expect(await prendreLeGrapheAnticipe('compte:1|voirComme:|par:', '"e1"')).toBeNull()
    expect(charger).not.toHaveBeenCalled()
  })

  it('présente l’ETag gardé, et sert la réponse au même lecteur sous le même ETag', async () => {
    const { charger, d } = dependances({ identite: 'compte:1|voirComme:|par:', etag: '"e1"' })
    anticiperLeGraphe(ARBRE, d)
    const prise = await prendreLeGrapheAnticipe('compte:1|voirComme:|par:', '"e1"', () => 10)
    expect(prise).not.toBeNull()
    expect(await prise!.promesse).toBe(INCHANGE)
    expect(charger).toHaveBeenCalledOnce()
    expect(etagConnu('arbre.graphe')).toBe('"e1"')
  })

  it('jette la réponse d’un autre lecteur, d’un autre ETag, ou trop vieille', async () => {
    const entete = { identite: 'compte:1|voirComme:|par:', etag: '"e1"' }

    anticiperLeGraphe(ARBRE, dependances(entete).d)
    expect(await prendreLeGrapheAnticipe('compte:2|voirComme:|par:', '"e1"', () => 10)).toBeNull()

    anticiperLeGraphe(ARBRE, dependances(entete).d)
    expect(await prendreLeGrapheAnticipe('compte:1|voirComme:|par:', null, () => 10)).toBeNull()

    anticiperLeGraphe(ARBRE, dependances(entete).d)
    expect(await prendreLeGrapheAnticipe('compte:1|voirComme:|par:', '"e1"', () => FRAICHEUR_MS + 1)).toBeNull()
  })

  it('sans ETag gardé, ne parie pas : aucun graphe entier demandé pour rien', async () => {
    const { charger, d } = dependances(null)
    anticiperLeGraphe(ARBRE, d)
    expect(await prendreLeGrapheAnticipe('compte:7|voirComme:|par:', null, () => 10)).toBeNull()
    expect(charger).not.toHaveBeenCalled()
  })

  it('ne se prend qu’une fois', async () => {
    const entete = { identite: 'compte:1|voirComme:|par:', etag: '"e1"' }
    anticiperLeGraphe(ARBRE, dependances(entete).d)
    expect(await prendreLeGrapheAnticipe(entete.identite, entete.etag, () => 10)).not.toBeNull()
    expect(await prendreLeGrapheAnticipe(entete.identite, entete.etag, () => 10)).toBeNull()
  })

  it('un échec de la requête anticipée ne laisse pas de rejet orphelin', async () => {
    const entete = { identite: 'compte:1|voirComme:|par:', etag: '"e1"' }
    const charger = vi.fn(() => Promise.reject(new Error('401')))
    anticiperLeGraphe(ARBRE, { memoire: { enteteGarde: () => Promise.resolve(entete) }, charger, maintenant: () => 0 })
    const prise = await prendreLeGrapheAnticipe(entete.identite, entete.etag, () => 10)
    await expect(prise!.promesse).rejects.toThrow('401')
  })
})
