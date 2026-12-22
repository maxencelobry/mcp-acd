# mcp-acd

Branchez une IA sur votre comptabilité ACD (i-Suite Expert). Elle analyse un dossier, cherche les anomalies, prépare le rapport du client et, si vous l’autorisez, vos écritures.

*[English version](README.en.md)*

> **Projet indépendant.** Il n’est ni fait, ni validé, ni soutenu par ACD. « ACD » et « i-Suite Expert » appartiennent à leur propriétaire.

![Rapport client produit par mcp-acd, avec des données inventées](docs/report.png)

*Le rapport client, ici avec des données inventées.*

## Ce que vous pouvez demander

- « Fais la revue de ce dossier avant la révision. »
- « Quels clients dois-je appeler cette semaine ? »
- « Prépare mon rendez-vous avec ce client, avec le rapport à lui remettre. »
- « Pourquoi les charges de Dupont ont augmenté par rapport à l’an dernier ? »
- « Quels clients doivent de l’argent depuis plus de 60 jours ? »
- « Y a-t-il des factures fournisseurs saisies deux fois ? »
- « Trouve les règlements qui correspondent aux factures ouvertes, et propose le lettrage. »
- « Passe cette facture de téléphone : 120 € TTC, TVA à 20 %, chez Orange. »

## Ce qui est calculé pour vous

Les chiffres sont calculés par le programme, pas par l’IA. Elle les explique, elle ne les invente pas.

| Demande | Ce que vous obtenez |
|---|---|
| Analyse complète | Du chiffre d’affaires au résultat net, comparé aux mêmes mois de l’an dernier, mois par mois, trésorerie, dettes, ratios, principaux clients, et les charges qui ont bougé avec leurs écritures |
| Revue de dossier | 15 contrôles : comptes d’attente, caisse négative, compte courant d’associé débiteur, doublons, mois manquants, vieilles factures, immobilisations passées en charges, montants inhabituels, TVA… classés par gravité, avec la preuve et quoi vérifier |
| Tour du portefeuille | Les dossiers à appeler en premier : trésorerie négative, perte, chute du chiffre d’affaires, saisie en retard (demande un utilisateur API) |
| Rapport client | Une page web prête à imprimer, avec graphiques |

Et aussi : balance, grand livre, factures en retard, TVA, FEC, documents, missions, et le reste de l’API ACD.

## Installation dans Claude Desktop

1. Téléchargez `mcp-acd.mcpb` dans les [versions publiées](https://github.com/maxencelobry/mcp-acd/releases).
2. Double-cliquez dessus, puis confirmez l’installation dans Claude Desktop.
3. Remplissez l’adresse ACD et **un** des deux accès :

| Accès | Ce qu’il ouvre | Pour qui |
|---|---|---|
| Clé API | un seul dossier | essayer sans risque (i-Suite 25.29 ou plus récent) |
| Utilisateur API, avec son mot de passe | tous les dossiers que vous lui avez ouverts | travailler sur le portefeuille |

**Avec une autre IA** : tout logiciel qui sait lancer un serveur MCP sur l’ordinateur convient ([réglages](README.en.md#setup)). ChatGPT dans le navigateur, lui, demande un serveur en ligne : il ne marche pas avec cette version.

Avec une clé API, ACD ferme certaines parties de l’API, comme les missions ou la suppression de documents.

**En option, le skill** : [`skill/acd-comptabilite`](skill/acd-comptabilite/SKILL.md) apprend à Claude dans quel ordre travailler et comment répondre à un expert-comptable. Il évite des lectures inutiles, donc de la consommation. L’extension marche aussi sans lui.

## Lire, et écrire si vous le décidez

**L’écriture est désactivée au départ.** Tant que la case « Autoriser l’écriture » n’est pas cochée, aucune demande d’écriture ne part vers ACD.

Une fois cochée, chaque écriture passe par deux étapes :

1. un **aperçu**, après contrôle de l’équilibre, des comptes, du journal, de l’exercice et des doublons ;
2. l’écriture, à l’identique de l’aperçu, quand vous avez dit oui.

Laissez Claude Desktop vous demander votre accord à chaque utilisation d’un outil d’écriture : ne choisissez pas « toujours autoriser ».

**L’API d’ACD ne sait pas supprimer une écriture.** Une erreur se corrige dans Comptabilité Expert, ou par une écriture inverse.

## Où vont les données

- Le programme tourne sur votre ordinateur et parle directement à votre serveur ACD. Rien ne passe par l’auteur.
- **Ce que l’IA lit est transmis à son éditeur** (Anthropic pour Claude), avec votre compte. Vérifiez les conditions de votre abonnement, vos obligations de secret professionnel et vos lettres de mission avant d’ouvrir un vrai dossier.
- Les fichiers n’entrent et ne sortent que par le dossier d’échange que vous choisissez. Un journal des écritures y est gardé (`mcp-acd-writes.jsonl`).

## Ce qui a été vérifié

La version 0.1.0 a été essayée sur un dossier fictif de la sandbox ACD, avec une clé API : analyse, revue, rapport, création d’écritures, lettrage, création de compte, dépôt de document et export du FEC. Seul Claude a servi pendant la conception, pas les autres IA.

Pas encore essayés sur un vrai serveur : l’accès par utilisateur API, donc le tour d’un portefeuille de plusieurs dossiers, et le téléchargement de documents. **Commencez par un dossier de test.** Une IA peut se tromper : relisez ce qu’il affirme et ce qu’il propose d’écrire.

## Installation et prise en main pour votre cabinet

Le logiciel est gratuit. Si vous voulez qu’on l’installe avec vous et qu’on forme votre équipe sur vos cas : [Maxence Lobry sur LinkedIn](https://www.linkedin.com/in/maxencelobry).

## Licence

[MIT](LICENSE), sans garantie.
