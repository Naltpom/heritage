<?php

declare(strict_types=1);

namespace App\Module\Core\EventSubscriber;

use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\HttpKernel\Event\ControllerArgumentsEvent;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\Event\ResponseEvent;
use Symfony\Component\HttpKernel\KernelEvents;

/**
 * `Server-Timing` sur toute réponse de l'API : `php` (la requête entière, du point de vue
 * de PHP), `auth` (le pare-feu), `boot` (de l'arrivée dans PHP au premier écouteur) et
 * `controleur` (l'action). Ce qui manque à `php` est le reste du noyau : routage, autres
 * écouteurs de requête et de réponse.
 *
 * Relevé du 14/12/2026 : `/api/session` attendait ~400 ms côté réseau pour ~50 ms de
 * calcul, et rien ne disait où passait le reste — dans PHP ou avant lui (proxy,
 * connexion). Le navigateur lit cet en-tête (Resource Timing), et le relevé de chargement
 * de `/arbre` l'écrit. `auth` isole le pare-feu : lecture de la session
 * ({@see \App\Module\Core\Security\SessionsSansVerrou}) et rechargement du compte.
 *
 * Que des durées : rien qui dépende de ce que le lecteur a le droit de voir. Il **s'ajoute**
 * à l'en-tête que pose déjà le graphe ({@see \App\Module\Tree\Controller\ArbreController}).
 */
final class ServerTimingSubscriber implements EventSubscriberInterface
{
    private ?float $premierEcouteur = null;
    private ?float $avantLePareFeu = null;
    private ?float $apresLePareFeu = null;
    private ?float $avantLeControleur = null;
    private ?float $apresLeControleur = null;

    public static function getSubscribedEvents(): array
    {
        // Le pare-feu écoute `kernel.request` en priorité 8 : on l'encadre.
        return [
            KernelEvents::REQUEST => [['premierEcouteur', 4096], ['avantLePareFeu', 9], ['apresLePareFeu', 7]],
            KernelEvents::CONTROLLER_ARGUMENTS => ['avantLeControleur', -4096],
            KernelEvents::RESPONSE => [['apresLeControleur', 4096], ['surReponse', -1100]],
        ];
    }

    /** `boot` : de l'arrivée dans PHP au premier écouteur — noyau, conteneur, routage exclu. */
    public function premierEcouteur(RequestEvent $event): void
    {
        if ($event->isMainRequest()) {
            $this->premierEcouteur = microtime(true);
            $this->avantLeControleur = $this->apresLeControleur = null;
        }
    }

    /** `controleur` : l'action elle-même, de ses arguments résolus à sa réponse. */
    public function avantLeControleur(ControllerArgumentsEvent $event): void
    {
        if ($event->isMainRequest()) {
            $this->avantLeControleur = hrtime(true) / 1e6;
        }
    }

    public function apresLeControleur(ResponseEvent $event): void
    {
        if ($event->isMainRequest() && null !== $this->avantLeControleur) {
            $this->apresLeControleur = hrtime(true) / 1e6;
        }
    }

    public function avantLePareFeu(RequestEvent $event): void
    {
        if ($event->isMainRequest()) {
            $this->avantLePareFeu = hrtime(true) / 1e6;
            $this->apresLePareFeu = null;
        }
    }

    public function apresLePareFeu(RequestEvent $event): void
    {
        if ($event->isMainRequest()) {
            $this->apresLePareFeu = hrtime(true) / 1e6;
        }
    }

    public function surReponse(ResponseEvent $event): void
    {
        $requete = $event->getRequest();

        if (!$event->isMainRequest() || !str_starts_with($requete->getPathInfo(), '/api')) {
            return;
        }

        $mesures = [];
        $debut = $requete->server->get('REQUEST_TIME_FLOAT');

        if (is_numeric($debut)) {
            $mesures[] = \sprintf('php;dur=%.1f', (microtime(true) - (float) $debut) * 1000);
        }

        if (null !== $this->avantLePareFeu && null !== $this->apresLePareFeu) {
            $mesures[] = \sprintf('auth;dur=%.1f', $this->apresLePareFeu - $this->avantLePareFeu);
        }

        if (is_numeric($debut) && null !== $this->premierEcouteur) {
            $mesures[] = \sprintf('boot;dur=%.1f', ($this->premierEcouteur - (float) $debut) * 1000);
        }

        if (null !== $this->avantLeControleur && null !== $this->apresLeControleur) {
            $mesures[] = \sprintf('controleur;dur=%.1f', $this->apresLeControleur - $this->avantLeControleur);
        }

        if ([] === $mesures) {
            return;
        }

        $entetes = $event->getResponse()->headers;
        $deja = $entetes->get('Server-Timing');
        $entetes->set('Server-Timing', implode(', ', array_filter([$deja, ...$mesures])));
    }
}
