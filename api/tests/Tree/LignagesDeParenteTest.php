<?php

declare(strict_types=1);

namespace App\Tests\Tree;

use App\Module\Tree\Entity\Person;
use App\Module\Tree\Serializer\EtatVivant;
use App\Module\Tree\Service\CalculParente;
use App\Module\Tree\Service\JeuDePlacementDoctrine;
use App\Module\Tree\Service\LignagesDeParente;
use App\Module\Tree\Service\ReglagesDeLArbre;
use App\Module\Tree\Service\ReglePersonneVivante;
use App\Module\Tree\ValueObject\IdentifiantDeNoeud;
use App\Module\Tree\ValueObject\JeuDePlacement;

/**
 * Les deux allègements de la fiche, contre la base : ils doivent rendre **exactement** ce
 * que rendait le chemin qui chargeait tout l'arbre.
 *
 * - la parenté d'une fiche, par les seules lignées utiles ({@see LignagesDeParente}),
 *   contre le calcul complet sur le jeu de placement — pour chaque ego, chaque personne ;
 * - le statut « vivant », par trois colonnes ({@see EtatVivant}), contre la règle appliquée
 *   aux entités — `sansDate` y passe par le repli par médiane.
 *
 * C'est aussi la preuve que la requête récursive tourne sur SQLite ; la CI la rejoue sur
 * PostgreSQL.
 */
final class LignagesDeParenteTest extends ArbreWebTestCase
{
    public function testLaParenteDUneFicheEgaleLeCalculComplet(): void
    {
        $conteneur = self::getContainer();
        $lignages = $conteneur->get(LignagesDeParente::class);
        $fournisseur = $conteneur->get(JeuDePlacementDoctrine::class);
        \assert($lignages instanceof LignagesDeParente && $fournisseur instanceof JeuDePlacementDoctrine);

        $jeu = $fournisseur->jeuComplet();
        $calcul = new CalculParente();
        $libellesVus = [];

        foreach ($this->personnes as $cleEgo => $ego) {
            $egoId = (int) $ego->getId();
            $complet = $calcul->pourTous(new JeuDePlacement($jeu->personnes, $jeu->familles, IdentifiantDeNoeud::personne($egoId)));

            foreach ($this->personnes as $cle => $personne) {
                $id = (int) $personne->getId();

                self::assertSame(
                    $complet[IdentifiantDeNoeud::personne($id)] ?? null,
                    $lignages->libelle($egoId, $id),
                    \sprintf('%s vu depuis %s', $cle, $cleEgo),
                );
                $libellesVus[] = $complet[IdentifiantDeNoeud::personne($id)] ?? null;
            }
        }

        // La comparaison ne vaut que si le jeu d'essai produit de vrais liens, pas que des `null`.
        $liens = array_filter($libellesVus, static fn (?string $l): bool => null !== $l && 'toi' !== $l);
        self::assertNotEmpty($liens, 'le jeu d\'essai ne nomme aucun lien');
        self::assertNull($lignages->libelle($this->idDe('ego'), self::FICHE_HORS_DE_L_ARBRE));
    }

    public function testLEtatVivantEgaleLaRegleSurLesEntites(): void
    {
        $conteneur = self::getContainer();
        $etat = $conteneur->get(EtatVivant::class);
        $regle = $conteneur->get(ReglePersonneVivante::class);
        $reglages = $conteneur->get(ReglagesDeLArbre::class);
        \assert($etat instanceof EtatVivant && $regle instanceof ReglePersonneVivante && $reglages instanceof ReglagesDeLArbre);

        $population = $this->em()->getRepository(Person::class)->findAll();
        $attendu = $regle->pourTous($population, $reglages->seuilVivantAnnees(), new \DateTimeImmutable());

        foreach ($population as $personne) {
            self::assertSame($attendu[$personne->getId()], $etat->estVivante($personne), (string) $personne->getDisplayName());
        }
    }
}
