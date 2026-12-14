<?php

declare(strict_types=1);

namespace App\Module\Tree\Service;

use App\Module\Core\Enum\Sex;
use App\Module\Tree\ValueObject\IdentifiantDeNoeud;
use Doctrine\DBAL\Connection;

/**
 * La parenté d'**une** personne, sans charger l'arbre.
 *
 * {@see CalculParente::pourTous()} a besoin de l'arbre entier : il nomme tout le monde. La
 * fiche, elle, n'affiche qu'un libellé. Avec 274 personnes la différence ne se voyait pas ;
 * avec 6 000, charger le jeu de placement complet pour une fiche coûtait 1,5 s par
 * requête — l'essentiel du temps d'ouverture d'une fiche.
 *
 * Le libellé ne dépend que de trois lignées : celle de l'ego, celle de la personne et, pour
 * la seconde passe (« époux de ta tante »), celles de ses conjoints. Une requête récursive
 * les remonte — quelques dizaines de lignes — et {@see CalculParente::entre()} leur applique
 * les règles de toujours.
 *
 * **Deux détails de l'adjacence sont repris à l'identique**, sans quoi les deux chemins
 * divergeraient sur les cas tordus :
 *
 * - une personne enfant de deux familles (adoption) garde **la dernière par identifiant**
 *   — d'où `ORDER BY f.id` et l'écrasement, y compris par une famille sans époux connu ;
 * - les conjoints suivent l'ordre des familles, et seule une famille aux **deux** époux
 *   connus en fait.
 *
 * Le SQL reste portable (PostgreSQL en service, SQLite dans les tests) : une seule
 * référence récursive, d'où le produit avec `(1, 2)` pour lire mari puis femme.
 */
final readonly class LignagesDeParente
{
    public function __construct(
        private Connection $connexion,
        private CalculParente $calcul = new CalculParente(),
    ) {
    }

    public function libelle(int $egoPersonneId, int $personneId): ?string
    {
        $parents = [];

        foreach ($this->filiations($egoPersonneId, $personneId) as $ligne) {
            $epoux = [];

            foreach ([$ligne['husband_id'], $ligne['wife_id']] as $epou) {
                if (null !== $epou) {
                    $epoux[] = IdentifiantDeNoeud::personne((int) $epou);
                }
            }

            $parents[IdentifiantDeNoeud::personne((int) $ligne['person_id'])] = $epoux;
        }

        $cible = IdentifiantDeNoeud::personne($personneId);
        $conjoints = [];
        $sexes = [];

        foreach ($this->unions($personneId) as $ligne) {
            $autre = (int) $ligne['husband_id'] === $personneId ? (int) $ligne['wife_id'] : (int) $ligne['husband_id'];
            $conjoints[$cible][] = IdentifiantDeNoeud::personne($autre);
        }

        $ids = [$personneId, ...array_map(static fn (string $c): int => (int) IdentifiantDeNoeud::identifiantBase($c), $conjoints[$cible] ?? [])];

        foreach ($this->connexion->fetchAllAssociative(
            'SELECT id, sex FROM tree_person WHERE id IN (?)',
            [array_values(array_unique($ids))],
            [\Doctrine\DBAL\ArrayParameterType::INTEGER],
        ) as $ligne) {
            $sexes[IdentifiantDeNoeud::personne((int) $ligne['id'])] = Sex::from((string) $ligne['sex']);
        }

        return $this->calcul->entre($parents, $conjoints, $sexes, IdentifiantDeNoeud::personne($egoPersonneId), $cible);
    }

    /**
     * Chaque lien enfant → famille des lignées utiles, dans l'ordre des familles.
     *
     * @return list<array{person_id: int|string, husband_id: int|string|null, wife_id: int|string|null}>
     */
    private function filiations(int $ego, int $personne): array
    {
        $sql = <<<'SQL'
            WITH RECURSIVE graines(pid) AS (
                SELECT CAST(:ego AS INTEGER)
                UNION SELECT CAST(:personne AS INTEGER)
                UNION SELECT husband_id FROM tree_family WHERE wife_id = :personne AND husband_id IS NOT NULL
                UNION SELECT wife_id FROM tree_family WHERE husband_id = :personne AND wife_id IS NOT NULL
            ),
            lignee(pid) AS (
                SELECT pid FROM graines
                UNION
                SELECT CASE r.n WHEN 1 THEN f.husband_id ELSE f.wife_id END
                FROM lignee l
                JOIN tree_child c ON c.person_id = l.pid
                JOIN tree_family f ON f.id = c.family_id
                CROSS JOIN (SELECT 1 AS n UNION ALL SELECT 2) r
                WHERE CASE r.n WHEN 1 THEN f.husband_id ELSE f.wife_id END IS NOT NULL
            )
            SELECT c.person_id, f.husband_id, f.wife_id
            FROM tree_child c
            JOIN tree_family f ON f.id = c.family_id
            WHERE c.person_id IN (SELECT pid FROM lignee)
            ORDER BY f.id, c.id
            SQL;

        /** @var list<array{person_id: int|string, husband_id: int|string|null, wife_id: int|string|null}> */
        return $this->connexion->fetchAllAssociative($sql, ['ego' => $ego, 'personne' => $personne]);
    }

    /**
     * Les familles où la personne est l'un des **deux** époux connus, dans l'ordre.
     *
     * @return list<array{husband_id: int|string, wife_id: int|string}>
     */
    private function unions(int $personne): array
    {
        /** @var list<array{husband_id: int|string, wife_id: int|string}> */
        return $this->connexion->fetchAllAssociative(
            'SELECT husband_id, wife_id FROM tree_family
             WHERE (husband_id = :p OR wife_id = :p) AND husband_id IS NOT NULL AND wife_id IS NOT NULL
             ORDER BY id',
            ['p' => $personne],
        );
    }
}
