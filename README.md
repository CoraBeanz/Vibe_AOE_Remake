<div align="center">

# Hearthmarch

**An original 3D real-time strategy game that runs in the browser.**

Villagers and a four-resource economy, a race through four ages,<br>
armies with real counters and micro, and 4v4 team games with friends and bots.

[Play it](#play-it) · [The game](#the-game) · [Controls](#controls) · [Develop](#develop) · [Documentation](#documentation)

[![CI](https://github.com/CoraBeanz/Vibe_AOE_Remake/actions/workflows/ci.yml/badge.svg)](https://github.com/CoraBeanz/Vibe_AOE_Remake/actions/workflows/ci.yml)

<img src="docs/images/banner.jpg" alt="A 4v4 on the open steppe: the player's blue army stands at the edge of a teal ally's town against the orange and red armies of two enemies, a battering ram among them" width="100%">

<sub>A 4v4, half an hour in. Every picture of a match on this page was taken from a real match played by the game's own bots.</sub>

</div>

Hearthmarch is made in the spirit of the classic medieval "ages" strategy games, and everything in it is its own: the name, the factions, the maps, the models and the sounds. It ships no art or audio files at all. Models and the way they move are written in code, icons are rendered from the models and sound is synthesised, so the game is a small download that runs on an ordinary laptop.

> **Status:** early and playable. Skirmish against bots and hosted multiplayer for up to eight players both work. *Hearthmarch* is a working title; the repository keeps the name `Vibe_AOE_Remake`.

## The game

<table>
  <tr>
    <td width="50%"><img src="docs/images/town.jpg" alt="A town in the Citadel Age with the Great Hall selected: houses, farms, villagers at work, the resource bar, the minimap and the command card"></td>
    <td width="50%"><img src="docs/images/battle.jpg" alt="The player's army selected in the middle of a battle beside a town, with health bars, the selection panel and the command card"></td>
  </tr>
  <tr>
    <td valign="top"><b>Grow a town.</b> Villagers gather food, wood, gold and stone and carry them home. Houses raise the population limit, farms never run out and their food goes straight to the stockpile, and four ages (Hearth, Banner, Citadel, Crown) unlock buildings, units and upgrades.</td>
    <td valign="top"><b>Fight with your hands.</b> Every attack has a wind-up and a reload, and arrows and stones are real projectiles that can be dodged. Spears beat cavalry, cavalry beats archers, archers beat slow infantry, siege beats buildings.</td>
  </tr>
  <tr>
    <td><img src="docs/images/siege.jpg" alt="An army with battering rams storms the edge of an enemy town while the defenders gather"></td>
    <td><img src="docs/images/lobby.jpg" alt="A multiplayer room: a five-letter code, eight seats in two teams, match settings and chat"></td>
  </tr>
  <tr>
    <td valign="top"><b>Take a town, or hold one.</b> Rams and catapults bring buildings down. Palisades, stone walls and gates keep an army out until it breaks in. Waystones pay gold and give sight to whoever holds them.</td>
    <td valign="top"><b>Play with friends.</b> Open a room, share its five-letter code or link, and fill the empty seats with bots of four levels. Up to eight players in two teams, with chat, pause, reconnecting and spectators.</td>
  </tr>
</table>

### Nine units

<p align="center"><img src="docs/images/units.jpg" alt="The nine units standing ready in blue: Villager, Militia, Spearman, Archer and Skirmisher on foot, then the Outrider and the Lancer on horseback, the Battering Ram and the Catapult" width="100%"></p>

<p align="center"><sub>Villager, Militia, Spearman, Archer, Skirmisher · Outrider, Lancer, Battering Ram, Catapult. Drawn by the game's figure lab, a page that shows the units without a match.</sub></p>

Every unit is a figure with joints, and so is the great beast. Soldiers walk without sliding and strike on the very tick the blow lands, so what you see is what the simulation does. Villagers swing an axe at a tree, a pick at ore, a hoe on the farm and a hammer on a building site, and carry home what they gathered. The fallen topple where they stood. A whole army of one kind is still drawn in one go, which keeps a 4v4 at the population cap playable on a laptop.

### Three maps

<table>
  <tr>
    <td width="33%"><img src="docs/images/map-steppe.jpg" alt="Highgrass Steppe: open grassland with scattered woods, ore and three Waystones in front of a town"></td>
    <td width="33%"><img src="docs/images/map-gloamwood.jpg" alt="Gloamwood: narrow trails through dense forest in front of a town"></td>
    <td width="33%"><img src="docs/images/map-marchwood.jpg" alt="Marchwood: a town behind a belt of forest, with open land rich in gold beyond it"></td>
  </tr>
  <tr>
    <td valign="top"><b>Highgrass Steppe.</b> Wide open grassland with scattered woods. Nowhere to hide: scout early, raid often.</td>
    <td valign="top"><b>Gloamwood.</b> An ancient forest cut by narrow trails. Hold the chokepoints, or chop a new way through.</td>
    <td valign="top"><b>Marchwood.</b> Homes hidden in deep forest around an open heartland rich in gold and Waystones.</td>
  </tr>
</table>

Teammates start side by side, and every player gets the same starting resources.

### Friend and foe

<table>
  <tr>
    <td width="50%"><img src="docs/images/colours-own.jpg" alt="Minute 37 of a 4v4 with every player in their own colour: the player's blue soldiers and those of three allies, in teal, green and purple, meet the orange and grey soldiers of two enemies beside a Waystone that flies orange. The bar under the top bar says that the great beast's boon is with your team, and the minimap shows every town in a colour of its own"></td>
    <td width="50%"><img src="docs/images/colours-sides.jpg" alt="The same moment painted by side: the player's soldiers are still blue, every ally's are teal, and every enemy's soldier, the enemy's house and the banner on the Waystone are red. On the minimap the player's town is blue, the allies' towns are teal and the enemy's land is red, and the three dots on its corner are lit"></td>
  </tr>
  <tr>
    <td valign="top"><b>Every player in their own colour.</b> A new match deals the colours by side: your team starts in the cool ones (blue, teal, green, purple) and the other team in the warm ones (red, orange, yellow, grey), so nobody's ally is red. A colour you pick yourself is yours to keep.</td>
    <td valign="top"><b>The same moment, by side.</b> Press O, or the three dots on the corner of the minimap, and the map and the minimap are painted in three colours: you blue, your allies teal, every enemy red. The game remembers it for the next match.</td>
  </tr>
</table>

Hold Tab for the players under "Your team" and "Enemies", and for as long as you hold it the map shows the other painting. Select anything, and its panel says whose it is and whether that is an ally or an enemy.

### Shelter in the Great Hall

<p align="center"><img src="docs/images/shelter.jpg" alt="Minute twenty-three of a 2v2: an enemy's soldiers, in orange, fight the player's at the edge of a blue town, and arrows fly at them from the Great Hall. The hall is selected. A disc at the end of its bar says 15, its panel says Sheltering 15 of 15: 15 more arrows in every volley above a row of fifteen villagers, and its command card has Sound the alarm on Z and All clear on X" width="100%"></p>

When raiders come, ring the bell. Select your Great Hall and press Z, and the villagers nearby drop their work and run inside, as many as fifteen; soldiers on foot go in too, with a right-click on the hall. Nothing can harm them in there, and each one inside adds an arrow to every volley, so a full hall shoots sixteen arrows where an empty one shoots one. Six raiding swords last a minute and a half under an empty hall and ten seconds under a full one. Press X when it is over, and every villager walks back to the tree, the ore or the field it left.

It is a trade and not a wall. Villagers inside gather nothing, so a raid that makes you ring has cost you something all the same. Rams take no notice of arrows, a real army brings a full hall down nearly as fast as an empty one, and whoever was inside then stands in the open. The number at the end of a hall's bar says how many are inside, to you and to the raider. Bots do not shelter their people yet.

### The great beast

<table>
  <tr>
    <td width="50%"><img src="docs/images/lair.jpg" alt="The Cairnback, a great horned beast with standing stones on its back, asleep inside a ring of standing stones beside the Waystone at the middle of the map"></td>
    <td width="50%"><img src="docs/images/beast.jpg" alt="The Cairnback awake and selected in its ring of stones. Its panel says to fight it from inside the ring and what the team that hurts it most is paid; the top bar says Awake, and the minimap marks the lair at the middle of the map, between one team's towns in red, orange, yellow and grey and the other's in blue, teal, green and purple"></td>
  </tr>
  <tr>
    <td valign="top"><b>It sleeps at the middle of every map.</b> The Cairnback lies in a ring of standing stones round the central Waystone and wakes twelve minutes in. The top bar counts down to it for everyone.</td>
    <td valign="top"><b>Slaying it takes a team that means to.</b> It is fought from inside the ring, archers too. It goes for whoever is nearest, and it mends as soon as the ring is empty, so it falls to an army that stays, not to a raid.</td>
  </tr>
</table>

The team that did most of the damage is paid, whoever strikes the last blow: food and gold for every player, and Cairnblood, under which the team's soldiers mend by themselves between battles until the beast returns. It comes back ten minutes later, tougher and worth more every time, and it is as big as the teams of the match: a duel's beast has well under half the health of the one that the four armies of a 4v4 come for.

Nothing about it is hidden or left to chance. Where it lies, when it wakes, how strong it is and what it pays are fixed, the top bar says them, and every player is told when a team goes for it, so taking it is a plan, and so is striking the town of the team that went. A match can be set up without it.

<p align="center"><img src="docs/images/hunt.jpg" alt="Fifteen minutes into a 4v4: the soldiers of the enemy team's bots, in orange, yellow and grey, pour into the ring of standing stones where the Cairnback stands. A bar under the top bar shows the beast's health and that all the damage so far is the enemy team's. On the minimap one team's towns are in the warm colours and the other's in the cool ones" width="100%"></p>

Bots go for it too, as a team, and only when the sum says they can: they add up what their armies deal and how long their soldiers stand, gather beside the ring, go in together, and walk away from a fight that is lost. Easy bots never go. Hard and Brutal bots go only when the enemy could not take the kill from them, and they come when an enemy team tries it with too few soldiers. Allied bots tell you when they gather.

### Guarded camps

<table>
  <tr>
    <td width="50%"><img src="docs/images/camp.jpg" alt="A den of earth and stones with a pile of gold and sacks at its mouth, inside a ring of six standing stones at the edge of a wood. Three Cairnlings, horned beasts the size of a boar with a stone on their backs, stand round it"></td>
    <td width="50%"><img src="docs/images/clearing.jpg" alt="Minute nine of a 4v4: a bot's militia fight the three Cairnlings inside the ring. One guard is selected: its panel says 6 of 110 health, that the camp is roused, that three of three guards are left, that all the damage so far is this player's, and that the hoard is 150 food and 150 gold. The top bar has the camp's chip beside the beast's, and the minimap marks every camp with a ring"></td>
  </tr>
  <tr>
    <td valign="top"><b>A den beside every base.</b> Three Cairnlings guard a hoard of 150 food and 150 gold. Every player has a camp the same walk from home, and anybody may clear anybody's.</td>
    <td valign="top"><b>A small errand with a known price.</b> Eight of your first soldiers clear it and lose about three; ten or more lose nobody. The player whose soldiers did most of the work has the hoard.</td>
  </tr>
</table>

The guards harm nobody who has not harmed them. They are fought from inside the ring of stones, archers too; they never leave it, they are faster than anything you can train, and they mend within seconds once the ring is empty, so a camp falls to a warband that goes in together and stays, not to a raid or a trick. Eight minutes after it is cleared the guards are back, and the hoard with them, the same every time.

Like the beast, nothing about a camp is hidden or left to chance, and a match can be set up without them. Bots clear the camp beside their own base from Medium up, when the sum says the hoard pays for the fallen: they gather outside the ring, go in together, and go home if their town is attacked.

### Heroes, if you switch them on

<p align="center"><img src="docs/images/heroes.jpg" alt="A militiaman, for the size, and the four heroes in blue, each half as tall again as he is: the Oathblade in plate and a plumed helm with a great sword on its shoulder, the Bulwark in a great helm behind a tower shield, the Farshot in a feathered hat with a longbow, and the Wayseer, a bearded mage in a pointed hat with a staff" width="100%"></p>

Tick **Heroes** when you set up a match, and every player leads one hero of a class chosen beside their seat. It is off unless you switch it on: the plain game stays exactly as it is, and Keepfall never has heroes. Your hero starts behind your Great Hall, on the side away from the middle of the map, and that is where it comes back after a fall: the same place for everybody, seen from the middle.

| Class | Its part | What it learns at levels 2, 4 and 6 |
|---|---|---|
| **Oathblade** | The warrior. Fights at the front. | **Cleave:** every blow also strikes the enemies beside its target. **Warcry:** the soldiers of its team around it hit harder. **Relentless:** it strikes faster. |
| **Bulwark** | The tank. Very hard to bring down. | **Bastion:** more armour. **Shield Wall:** the soldiers of its team around it take less from every hit. **Unbowed:** it mends in a fight too, slowly. |
| **Farshot** | The archer. Outranges every archer. | **Keen Eye:** more range and sight. **Piercing Shots:** no armour turns its arrows. **Quick Draw:** it shoots faster. |
| **Wayseer** | The mage. Its bolt bursts among the enemy. | **Mending Light:** the soldiers of its team around it mend when they are out of a fight. **Wide Bolt:** the bolt bursts wider. **Renewal:** Mending Light reaches further and mends more. |

<table>
  <tr>
    <td width="50%"><img src="docs/images/hero-camp.jpg" alt="Minute seven of a 4v4 with heroes: the Oathblade of the bot in the player's seat, a head taller than the militia with it, fights the three Cairnlings beside their den. It stands on its mark in the player's blue with a soft light over it, and over its head is its plate: a crown, a 1 for its level and its health, with a white pointer above, as over every hero that is one's own. It is selected: its panel says 150 of 180 health, level 1, 40 of 75 experience, and its three skills with the levels they come at. In the top bar the chips of the hero and of the camp are red, because both are in a fight, and the minimap shows every hero as a star"></td>
    <td width="50%"><img src="docs/images/hero-battle.jpg" alt="Minute 25 of the same match, in the Crown Age: the Oathblade, now level 5, fights the purple player's soldiers where its own town meets an ally's. It stands on its mark in a shaft of pale blue light, a head taller than the soldiers round it, under its plate: a crowned 5 on the player's blue, its health, and the white pointer that marks one's own hero. Lower left, two enemy heroes stand together in a press of soldiers, and their plates are read as easily: a crowned 2 on teal and a crowned 5 on purple, each with a red bar. The Oathblade is selected: 310 of 310 health, 581 of 675 experience, Cleave and Warcry lit as learned and Relentless still to come at level 6. The chip in the top bar says Lv 5, the bar under it says that the player's team has the great beast's boon, and the heroes are stars on the minimap"></td>
  </tr>
  <tr>
    <td valign="top"><b>The camp is its first level.</b> A hero learns from what its team kills near it: enemy soldiers, enemy heroes, the guards of a camp, the great beast. A soldier teaches it far more than a villager does: a swordsman is worth 7 and a villager 2. No hero clears its camp alone at the start; with a few soldiers it does, and the three guards are worth a level.</td>
    <td valign="top"><b>Worth a handful of soldiers, and missed when it is gone.</b> Its own blows count for about four soldiers of its age through its first eight levels and for more with every level after, because there is no last level; its aura counts for more the larger the army around it. When it falls it is gone for three minutes, and longer the higher its level, before it is back at your Great Hall.</td>
  </tr>
</table>

A skill holds all the time from the level it comes at: there is nothing to press and nothing hidden. Nobody takes a hero for one of the crowd: it stands half as tall again as a soldier, on a mark and in a soft light of its owner's colour, and the plate over its head, with a crown, its level and its health, is drawn over every other bar. Your own has a white pointer over it, and on the minimap heroes are stars. Whoever selects a hero, friend or enemy, reads its level, its experience and its skills. The top bar has a chip for your own, and the key left of 1 selects it. What is left to you is what the genre is loved for: where the hero stands, what it strikes, and when it leaves a fight.

<p align="center"><img src="docs/images/hero-setup.jpg" alt="The skirmish setup with Heroes ticked: every seat has a class beside its faction, Oathblade, Bulwark, Farshot and Wayseer in turn, and a card under the seats describes the player's own hero, the Oathblade, with Cleave at level 2, Warcry at level 4 and Relentless at level 6" width="80%"></p>

Bots lead heroes too: a bot's hero comes along to the camp, to the great beast and on every attack. From Medium up a bot also looks after it. The hero waits for the soldiers it has got ahead of, a Farshot or a Wayseer keeps behind them in a fight, and a hero that is hurt or outmatched walks out, mends and comes back. And from Medium up a bot goes for yours: the soldiers that could bring a hero down within a few seconds turn on it, and let it go when it has got away. So a hero that is hurt has to leave a fight in time, yours as much as a bot's. In well over two thousand bot matches with heroes, matches were as long as without and camps were cleared two minutes sooner. A hero falls between one and a half and two times a match now that bots go for it, about a third more often than before. Half the heroes have their three skills by minute 10, 22 and 29. The levels have no end, and each takes more than the one before: a hero ends a match at level 8 or 9, and the highest of a match is 11 to 13 on average. The classes have been set against each other, two players of one against two of another: the Bulwark won three games in five, so it now learns its wall when the Oathblade learns its warcry and mends half as fast, and those two are level. Between bots the two classes at the front still beat the two that shoot three times in five in a 2v2; in a 4v4, a team that leads all four is level with one that doubles the two at the front. No match between people has been played with heroes yet, so the classes, the numbers and the skills are still a proposal: [docs/BALANCE.md](docs/BALANCE.md#heroes-the-balance-pass) has what was measured and what is still open, and [how fast the levels come](docs/BALANCE.md#heroes-that-learn-faster-and-without-end).

### Keepfall, the battle mode

<p align="center"><img src="docs/images/keepfall.jpg" alt="Keepfall, six minutes into a 4v4: enemy soldiers in yellow and red pour through the gateway of an allied fort, and its green riders meet them in the yard between the four keeps. The top bar counts keeps, kills toward the next age, razes and soldiers, and the panel of the player's own keep says that it shoots two arrows a volley, musters a Swordsman every seven seconds and that the player has 37 of 64" width="100%"></p>

For a fight without an economy, choose **Keepfall** under Mode in the skirmish setup or in a room. It plays like the castle battle that the community of the genre plays on its custom maps, with this game's own factions and soldiers.

- **You start in a fort:** a square of stone wall with a Watchtower on each corner, a gateway that faces the middle of the map, a small gate at the back, and four keeps. Nobody builds a new keep.
- **Your keeps muster by themselves**, for nothing, and your faction decides what: Swordsmen for Valemark, Archers for the Thornwood Clans, Spearmen for the Solari League, Outriders for the Stormriders. They keep your army at a number and stop there, so you are back at strength a few minutes after a lost fight, and nobody wins by waiting.
- **Your own kills bring your ages**, and with an age every upgrade of it. Nobody follows you there and no clock helps, so a soldier thrown away is a step toward better soldiers for whoever killed it.
- **Razed buildings bring villagers.** Bring down an enemy gate, a tower, a yard or a keep (your faction needs one or two for the first), and every raze from then on sends two villagers to your fort. They lay the Barracks, the Archery Range, the Stable and the Siege Yard, which train the soldiers your keeps do not, and walls, gates and towers. Nothing has a price.
- **Keeps fall to rams**, which come from a Siege Yard in the Citadel Age and which arrows cannot hurt. Every keep shoots a volley of two arrows at whatever comes near, and a fort has four of them, so nobody stands in a fort's yard for long. Lose your last keep and you are out, with everything you still have. You cannot pull down your own keeps, gates or towers.

The top bar counts your keeps, your kills toward the next age and your razes toward villagers. Between Hard bots a duel takes about twenty-five minutes and a 4v4 a little over half an hour. Nobody has played it against people yet, so every number in it is a first proposal: [docs/GAME_DESIGN.md](docs/GAME_DESIGN.md#keepfall-the-battle-mode) has the rules and why, and [docs/BALANCE.md](docs/BALANCE.md#keepfall-as-the-castle-battle) what bot matches say.

### What is in it

- **Economy:** villagers gather food, wood, gold and stone and carry them to drop-off buildings; houses raise the population limit; farms never run out, and a farmer carries nothing: what its field grows is in the stockpile at once, wherever the farm lies. A villager you call away to build, to repair or to fight goes back to the work it was doing, one whose trees or ore run out moves on to more of the same beside one of your drop-offs, and a rally point on a tree moves on when the tree is felled. With nothing of its kind left it stops, and the idle-villager button counts it.
- **Four ages:** Hearth, Banner, Citadel and Crown, each unlocking buildings, units and upgrades.
- **Combat with micro:** every attack has a wind-up and a reload, arrows and stones are real projectiles that can be dodged, and units earn ranks for kills. Stances, patrol routes with as many as twelve points (or closed to a round), an attack-move in one click (Ctrl+right click, or every right click of your soldiers if you turn that on in Settings) and control groups are all there, and a barracks can be told which stance its new soldiers step out with.
- **Four factions** on one shared, readable unit roster, each with three small bonuses: Valemark (sturdier infantry, cheaper farms), the Thornwood Clans (wood, and archers that train sooner and reach further), the Solari League (gold, cheaper technologies, faster ages) and the Stormriders (faster cavalry, cheaper riders, villagers that are quick on their feet). The bonuses are for the standard game; in Keepfall a faction decides which soldier your keeps muster.
- **Walls and gates:** palisades from the first age, stone walls and gates from the second. Drag to lay a line; your team walks through your gates and enemies do not; armies break in where a wall is in their way.
- **Sides you can read:** a match deals your team the cool colours and the other team the warm ones, one key paints the whole map by side (you blue, allies teal, enemies red), and the players list and every selection panel say ally or enemy in words.
- **Shelter in the Great Hall:** a hall takes fifteen of your villagers and soldiers on foot inside, where nothing can harm them, and each one inside adds an arrow to its volley. Sound the alarm and the villagers nearby run in; give the all clear and each goes back to the work it left.
- **Waystones:** standing stones that give gold and vision to whoever holds them. One stands at the middle of the map and one between every two neighbouring starts, so every player has one that is as near to them as everybody else's is.
- **The great beast:** the Cairnback, asleep in its lair at the middle of the map until minute twelve. The team that slays it is paid in food and gold, and its soldiers mend between battles until the beast is back, tougher and worth more. It is as big as the teams of the match. Its state is on every player's screen, and a match can be set up without it.
- **Guarded camps:** a den beside every player's base where three Cairnlings guard a hoard of food and gold. Whoever clears it with their soldiers has the hoard, and the guards are back eight minutes later. A match can be set up without them.
- **Heroes, as a setting:** switched on, every player leads one hero of a class picked before the match (Oathblade, Bulwark, Farshot or Wayseer). It gains levels without end from what its team kills near it, from soldiers above all, learns three skills that hold all the time, and is gone for minutes when it falls. Off unless a match asks for it.
- **Market and tribute:** sell food, wood and stone for gold or buy them back on one price list the whole match shares and every trade moves; send resources to an ally for a fee.
- **Ways to win:** conquest, and two endings a match can switch on: Concord (hold most Waystones through a countdown that everyone sees) and a time limit decided on score.
- **Spies:** a match that is won should not go on while you look for the last house. From the Banner Age the Great Hall can send out Spies, and your team then sees whatever your enemies see, every unit and every building, for the rest of the match. They cost 200 gold and 40 more for every villager your enemies have: little against a beaten enemy, a fortune against a thriving one. Everybody is told when spies go out.
- **Keepfall:** the battle mode above, a match of forts, keeps and armies with no economy at all. Bots play it at all four levels: they raid gates and towers for villagers, build yards, besiege keeps with rams, and from Medium up resign a match that is lost.
- **Bots** at four levels (Easy, Medium, Hard, Brutal). They act only through the same commands a player has and get no free resources. Each favours one of three armies: archers behind a line of spearmen, lancers with archers behind them, or swords and spearmen with lancers beside them. From Medium up a bot fields the army it planned, saving for the soldiers it is short of and adding the buildings they come from, and Hard and Brutal answer what the enemy fields. Brutal also hits and runs with a handful of archers, as a player would, and lets a longer line stand and shoot. From Medium up a bot guards its town: its soldiers at home hold their ground, a rider or a few raiders at the door draw a picket and not the army, and the army still sets out when its time comes. From Medium up they pick one enemy as a team, come to an ally's aid, trade at the Market and resign a lost game. A bot's Outrider rides to the Waystone that is its own by its place on the map, and from Medium up on to the others on its team's side; the one at the middle it leaves to the armies. In a Concord match they march to break an enemy countdown (Easy wakes up in its last two minutes), and from Medium up they guard their own Waystones and claim the ones on their side of the map. From Medium up they also go for the great beast together when their armies are enough, and Hard and Brutal bots march on an enemy team that tries it; and each clears the guarded camp beside its base once the soldiers it has at home are enough. In a match with heroes a bot's hero goes with its soldiers, and from Medium up the bot looks after it: the hero waits for its wave, keeps behind its soldiers, and leaves a fight that is too much for it. From Medium up its soldiers also turn on an enemy's hero that they can bring down within a few seconds.
- **Multiplayer:** rooms, teams, chat, pause, reconnect, spectators. When a player's connection drops, a bot holds their seat within seconds and hands it back the moment they return, so nobody's team plays a town short. One deterministic simulation runs on every player's machine and on the server, which compares them and repairs a client that drifts.

## Play it

You need [Node.js](https://nodejs.org) 22 or newer (22 is the version the project is built and tested on).

```bash
git clone https://github.com/CoraBeanz/Vibe_AOE_Remake.git
cd Vibe_AOE_Remake
npm ci
npm run build
npm start
```

Then open <http://localhost:8787>. **Skirmish** starts a game against bots (the default is a 4v4 with three allied bots). **Multiplayer** opens a room with a five-letter code.

<p align="center"><img src="docs/images/skirmish.jpg" alt="The skirmish setup screen: eight seats with factions and teams, the mode, three maps, starting resources, population cap, the optional endings, the great beast and the guarded camps ticked, and Heroes left unticked" width="80%"></p>

### Play with friends

- **Same network (LAN):** one person runs the commands above; everyone else opens `http://<that computer's IP address>:8787` and joins the room by its code or link.
- **Over the internet:** the server needs to run somewhere public. [docs/HOSTING.md](docs/HOSTING.md) compares hosts and gives click-by-click steps. The repository already contains a `Dockerfile`, a Render Blueprint (`render.yaml`) and a Fly.io config (`fly.toml`).

Up to eight players per room, with bots filling empty seats. A dropped player can rejoin the same seat, and late arrivals can watch.

## Controls

Left click selects, right click gives the order that fits what is under the pointer, and the command card is laid out like the left side of the keyboard. An order is answered where it was given: a ring on the ground, or a box that closes round the tree, the mine, the farm or the enemy it was given on. The full guide is in the game under **How to play**.

<details>
<summary><b>Every control</b></summary>

<br>

| Input | Action |
|---|---|
| Left click / drag | Select a unit or building / box-select units |
| Double-click or Ctrl+click | Select everything of that type on screen |
| Shift+click | Add to or remove from the selection |
| Right click | Move, attack, gather, build, repair, take shelter or set a rally point |
| Shift+right click | Queue the order after the current one |
| Q W E R T / A S D F G / Z X C V B | The command card buttons, laid out like the keyboard |
| Ctrl+right click | Attack-move in one go: the soldiers go there and fight everything on the way. Settings can make every right click of your soldiers do this; Ctrl+right click is then the plain walk |
| A, then left click | Attack-move from the command card (Shift+click adds further points) |
| S | Stop |
| D, then left click | Patrol: to and fro between here and there, fighting what comes near, until the next order |
| D, then Shift+clicks | A patrol route of more points, walked out and back; a Shift+click where the route began makes it a round. The routes of the selected soldiers are drawn on the ground |
| Z / X / C | Stance of the selected soldiers: aggressive (chase what they see) / defensive (a short way, then back to their post) / hold position (never leave the spot) |
| Z / X / C, at a building that makes soldiers | The stance its new soldiers step out with (in Keepfall, at a keep) |
| Right click on your Great Hall, or G | Take shelter: the selected villagers and soldiers on foot go inside, where nothing can harm them and each adds an arrow to the hall's volley (G: into the nearest hall with room). A villager right-clicked on a damaged hall mends it instead |
| Z / X, at a Great Hall | Sound the alarm: the villagers nearby run inside / All clear: everybody comes out, and villagers go back to their work. Click a unit in the hall's panel to send out only that one |
| Palisade or Stone Wall chosen, then drag | Lay a line of segments from where you press to where you let go; the pointer shows how many and what they cost (Shift keeps the piece in hand, right click cancels) |
| Gate chosen, then click | Place a gate in a gap, or on a finished wall segment of yours to replace it |
| Q W E / A S D / Z, at a Market | Sell food, wood or stone for gold / buy them with gold (Shift: five lots) / open the tribute panel |
| Ctrl+1…9, then 1…9 | Save and recall control groups (Shift+1…9 adds the selection to a group; press a number twice to jump there) |
| . and , | Next idle villager (Shift+. selects all idle villagers) / all military units |
| H or Home, Space | Jump to your Great Hall (in Keepfall, your keep) / to the last alert |
| Click the beast's chip in the top bar | Look at the great beast's lair (right click the beast to attack it, once it is awake) |
| Click the camp's chip in the top bar | Look at the guarded camp beside your base (right click a guard to attack it) |
| ` (the key left of 1), or click the hero's chip in the top bar | In a match with heroes: select your hero; again to look at it |
| O, or the three dots on the corner of the minimap | Paint the map and the minimap by side: you blue, your allies teal, every enemy red. Again for every player's own colour. The game remembers which you chose |
| Tab (hold) | Show the players: your team and your enemies, colours, factions and ages, and in a match with heroes everybody's hero with its level. While it is held the map is painted the other way, by side or in the players' own colours |
| Arrow keys, the mouse pushed to a side of the screen, middle-drag, mouse wheel | Move and zoom the camera. In a browser window the view keeps moving while the pointer is past the edge it left over; on a full screen the pointer stops at the edge. Settings turns the mouse's part off |
| Alt+Enter, or the button beside the menu button | Full screen and back, so that the mouse stays on the game. In Chrome and Edge, Esc stays the game's key there and holding it leaves the full screen; in other browsers Esc leaves it (the browser's own full screen, F11, keeps Esc for the game in all of them) |
| Delete | Destroy the selected unit or building |
| Esc, F10, P or Pause | Cancel, deselect or menu / menu / pause |
| Enter, Shift+Enter | Chat with everyone / with allies (multiplayer) |
| Alt+click, or N | Signal the spot under the pointer to your allies (multiplayer) |

</details>

## Develop

New here, or an AI agent? Start with [CLAUDE.md](CLAUDE.md): commands, a map of the repository, the rules that keep multiplayer in step, and recipes for common changes. The longer documents are listed under [Documentation](#documentation).

```bash
npm run dev         # game server on :8787 and the client with hot reload on :5173
npm run typecheck   # TypeScript, whole tree
npm test            # simulation, regression and networking tests
npm run build       # client bundle (dist/client) and server bundle (dist/server)
npm run bench       # headless bot game: npm run bench -- 4 20 steppe 7
```

Handy URLs while developing (on the dev client):

- `/?quick=1&bots=3&teams=2v2&seed=7` starts a skirmish at once.
- `/?quick=1&spectate=1&bots=8&reveal=1` watches an all-bot game.
- `/?quick=1&bots=1&concord=6&limit=30` adds a Concord countdown and a time limit, both in minutes; `&wilds=0` leaves the great beast out and `&camps=0` the guarded camps.
- `/?quick=1&teams=2v2&heroes=1&hero=wayseer` starts a skirmish in which every player leads a hero, and yours is a Wayseer.
- `/?lab=figures` opens the figure lab: every unit's figure and animations, without a match (`&heroes=1` shows the four heroes).
- `window.__hm` in the browser console holds the running session and driver.

### Layout

| Path | What lives there |
|---|---|
| `src/sim/` | The deterministic simulation: rules, units, economy, combat, pathfinding, map generation, bots. No DOM, no Three.js. Shared by client and server. |
| `src/client/` | The browser game: the Three.js renderer (behind one interface, so that it can be replaced), the units' figures and animations, HUD, input, minimap, menus, lobby, sound. |
| `src/net/` | The driver interface, the local (single-player) driver, the network driver and the wire protocol. |
| `server/` | The game server: static files, rooms, authoritative simulation, WebSocket. |
| `tests/` | Vitest suites: simulation, regressions, networking, balance, map generation, and one per feature (stances, endings, market, walls, shelter in the Great Hall, farming, Keepfall, the great beast and the bots that hunt it, the guarded camps and the bots that clear them, the heroes and the bots that look after theirs and go for an enemy's, the armies bots field, the guard of their town, the factions' bonuses, spies, the units' figures). |
| `scripts/` | Development tools (`dev.mjs`, `bench.ts`), balance tools, `screenshots.cjs`, which retakes the pictures on this page, and `renderstats.cjs`, which counts what the renderer draws. |
| `docs/` | Architecture, game design, roadmap, contributing, hosting, balance and design research; `docs/images/` holds the pictures. |

### Two rules that matter most

1. **The simulation must stay deterministic.** Multiplayer is lockstep: every client and the server run the same simulation from the same commands and compare hashes. Inside `src/sim` use only `+ - * /` and `Math.sqrt`, `floor`, `round`, `ceil`, `abs`, `min`, `max`, `imul`. No `Math.random`, `Math.sin`, `Math.cos`, `Math.pow`, `Date` or anything else that can differ between machines; `src/sim/dmath.ts` has deterministic replacements. A test enforces this.
2. **Client and server must be built from the same commit.** A server and a page running different simulation code disagree every tick.

The full set of rules, with reasons, is in [CLAUDE.md](CLAUDE.md#hard-rules) and under [Determinism rules](docs/ARCHITECTURE.md#determinism-rules).

## Documentation

| Document | What it is for |
|---|---|
| [CLAUDE.md](CLAUDE.md) | The starting point for contributors and AI agents: commands, repository map, hard rules, recipes, how to verify a change. `AGENTS.md` points to it. |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the simulation, the multiplayer protocol, the server and the client work. |
| [docs/GAME_DESIGN.md](docs/GAME_DESIGN.md) | What the game is and why: pillars, ages, counters, factions, waystones, deliberate differences from the genre. |
| [docs/ROADMAP.md](docs/ROADMAP.md) | What is done, in progress and planned, known limitations and technical debt. |
| [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) | Setup, the edit and test loop, code style, testing with friends, reporting desyncs and balance problems, the pull request checklist. |
| [docs/HOSTING.md](docs/HOSTING.md) | Running a server for friends. |
| [docs/BALANCE.md](docs/BALANCE.md) | Balance method and findings. |
| [docs/DESIGN_RESEARCH.md](docs/DESIGN_RESEARCH.md) | What players value in the genre, with sources, and the recommendations the roadmap draws on. |

## What is next

**New in the game.** All three ideas from the people who play it are in: the great beast, the guarded camps, and now heroes, as a setting that is off unless a match asks for it. Bots go for the beast and their camp, take their hero along, look after it and go for an enemy's, and each of the three has been measured on bot matches: some six hundred and fifty for the beast, a hundred and seventy for the camps, and more than three thousand for heroes, played with them and without, in which the classes were set against each other and one of them, the Bulwark, was changed. None has been played between people yet, so their names and numbers are still proposals.

**A map with no better side.** The last of those matches turned up something that had nothing to do with heroes: between two equal bots, the one that sat in the west of the map won 63 duels in a hundred. It was the Outriders. Every bot sent its own to the same Waystone, the first to arrive cut the other down, and its owner held every Waystone from the first minute on. Now every player has a Waystone of their own, bots ride for theirs and nobody else's, and over some five thousand new bot matches east and west, north and south come out level. A hero's place was the last thing of that kind: it starts and comes back behind its hall now, which is the same place for everybody.

**The bots' armies.** The balance pass on the factions began with the bots' armies. Bots used to train whatever they could pay for at the moment, so every army came out nearly half archers whatever its plan said, and bots that favoured infantry lost more than nine games in ten to the others. Now a bot saves and builds for the army it planned, and over five thousand bot matches since then the three armies are level between Hard bots and between Medium ones, with no unit's numbers changed.

**The Stormriders.** That let the factions be measured by themselves, and one was far behind: with a little speed for their cavalry and a cheaper Outrider, the Stormriders won one game in four against the others, whatever army their bots fielded. Some seventeen thousand matches tried what would help and measured it twice. More speed did nothing for a bot; villagers that walk a tenth faster and Lancers a tenth cheaper did, and with those the Stormriders won 42 duels in a hundred against the other three, half their 2v2s and 40 4v4s in a hundred. The cheaper Lancer also showed up a mistake in the bots, which is mended: they weighed an army by what its owner had paid for it, and so took cheaper riders for weaker ones.

**Brutal bots.** Every archer of a Brutal bot stepped back from a sword between two shots, forty of them at once, which no hand can do and no army on foot could answer, so between Brutal bots an army was worth the archers in it. Now a Brutal bot does that with a dozen archers or fewer, as a player does with a group, and a longer line stands and shoots. Over some six thousand matches its infantry went from 26 wins in a hundred against its archers to 44, and the default 4v4 is level.

**The Solari League.** The faction at the top won 54 to 59 games in a hundred against the other three, most in the default 4v4. Each of its bonuses was taken out in turn to see which did it, and its gold mining is a tenth faster now, where it was 15 in a hundred; over some ten thousand matches it wins 51 to 52. The same matches asked the default 4v4 of every faction for the first time: four of Thornwood win 57 games in a hundred and four Stormriders 40.

**Keepfall.** Valemark's sturdier infantry won two duels in three in that mode, because every army opens as swords and a sword that stands two blows more wins the opening, and no smaller bonus was level. So no faction's bonuses count in Keepfall now: every player commands the same soldiers. That left the three armies its bots field, and the one with riders won two team games in three, because a keep falls to rams and Lancers are what catches rams. Every army a bot fields there has Outriders and Lancers in it now, and over some eighteen thousand Keepfall matches the armies of archers and of riders are level in team games, with the infantry army still the weakest of the three.

**The two ends.** That left the two ends of the default 4v4, where four of Thornwood won 57 games in a hundred against four of another faction and four Stormriders 40. Some twenty-five thousand bot matches asked why, and it was not the armies their bots favour. The Stormriders' Lancers cost 13 in a hundred less now, where it was ten, and four of them win 51 games in a hundred where they won 42. Fifteen in a hundred less was tried first and put them on top of the other three, so it was taken back. Thornwood was left as it is: it leads over the Stormriders and Valemark and not over the League, on new maps it stood level in the default match, and a single point off its wood bonus already cost it four duels in a hundred. With every faction set against every other, the League, Thornwood and the Stormriders each won 51 games in a hundred of the default 4v4 then, and Valemark 47.

**Valemark.** That left Valemark the last of the four by a little. Some seventeen thousand bot matches asked what the faction has: its cheaper farms are most of it, the health of its infantry counts for less than half as much, and more of that health did nothing at all, because a Sword with two points more stands exactly the blows it stood. So the dial was the price of a farm. At 35 in a hundred less Valemark came out on top of the other three in the default 4v4, so its farms cost a third less now, 40 wood where they cost 42. On maps that nothing had been played on, four of Valemark won 53 games in a hundred of the default 4v4 with that, where they won 42 without. With every faction set against every other, four of Valemark win half their games of the default 4v4 now. Nearly all of that came out of one pairing: Valemark beats the League in 58 games of a hundred where it lost 57, and the League, which had held level by that pairing, is last in the default 4v4 now with 46 in a hundred, though still first in duels and 2v2s. Thornwood leads the default 4v4 with 54.

**The map.** The two ends of the default 4v4 turned out to be one thing, and not the factions' doing. Read by the kind of map, four of Thornwood win 66 games in a hundred in the forest and 41 on the open steppe, and four Stormriders 43 and 57, which is further apart than any two factions are. With the same army on both sides Thornwood stands the same on every map, so it is the army: a whole side of archers holds a forest trail and is ridden down in the open, and a faction's bots field the faction's army wherever they are. A bot that looks at the map before it picks its army was tried over some 2,600 bot matches. Its side won no more games, and where every bot did it nearly a third of the forest games had no winner within the hour, so nothing was changed. Asked again on new maps in some 1,150 more, the finding held between Hard bots and, in the forest, between Brutal ones. Between Medium bots the map decides nothing, and their army of riders beats their army of archers in six games of ten wherever they play, which is on the list. Every ladder prints its results by map now.

**A town that keeps its army.** The stances are there so that a player's soldiers cannot be led about by one enemy unit, and bots did not use them. Asked why a bot's army could be baited, the game gave a larger answer than the stance: a bot sent every soldier it had at home after whatever came near its hall, again and again, and did nothing else while it was there. One Outrider riding round a Hard bot's town had the whole army in a string behind it and kept the bot from ever setting out. From Medium up a bot guards its town now. Its soldiers at home stand on the defensive stance, a rider or a few raiders at the door draw a picket worth twice what has come, and the army waits where it was and sets out when its time comes; a real attack is still met by everybody. Between bots, who do not bait each other, it costs nothing that 3,360 matches could see: with one side guarding and the other not, the side that guards won 55 duels in a hundred and half of the team games. An Easy bot can still be led about, which is left for a new player to find.

**Farmers that carry nothing.** Farms never needed reseeding. A farmer still filled its hands and walked them to a granary or a hall, so the farms that touched one lost nothing and every farm further out paid for its place. Now a farmer carries nothing: what its field grows is in the stockpile as it is grown, wherever the farm lies. A field gives a tenth less a second for it, which is what the walk took in bot matches of every size, so a town has the food it had and the ages come when they came.

**Shelter in the Great Hall.** From the first matches on the hosted game came the wish for a way to house units in the Great Hall, safe from attack and adding to its arrows. A hall takes fifteen villagers and soldiers on foot now, each one inside adds an arrow of the hall's own to every volley, an alarm calls the villagers in and the all clear sends each back to the work it left. Under a full hall six raiding swords are gone in ten seconds, where an empty one needs a minute and a half; against rams or an army of the late ages a full hall falls nearly as fast as an empty one, and whoever was inside comes out alive in the middle of it. Only people use it so far: bots do not ring the bell.

**Spies.** A player is out when their last building falls, and the last buildings of a beaten player are a lumberyard at the far end of a wood and a few houses under the fog. A bot finds them, because a bot sees the whole map. A person looked for them while a match that was decided went on. Now the Great Hall can send out Spies from the Banner Age: the team sees whatever its enemies see, for the rest of the match. The price is what keeps the fog in every other match: 200 gold and 40 more for every villager the enemies have. A beaten Easy bot has 2 to 18 villagers left when its last hall falls, so finding the rest of it costs 280 to 920 gold. A whole side of four Hard bots works up to some 270 villagers, which makes the price about 11,000 gold: more than any of the four gathers in 25 minutes.

**The lancer.** The first report on a unit from a real game was that heavy cavalry is far too strong and that pikemen and archers do too little to it. Measured, it was so: ten Lancers rode down fifteen Spearmen and thirty Archers, spears with archers behind them lost to Lancers of the same price until every upgrade of the Citadel Age was bought, and a Lancer stood 39 arrows. A Lancer has 100 health now, where it had 115, and a point less of each armour; Heavy Lances add a little less; and Spearmen hit cavalry harder. Fifteen Spearmen beat ten Lancers at every stage of a match, a line of spears with archers behind it beats Lancers of the same price with or without upgrades, and a Lancer falls to 25 arrows. It is still the strongest soldier one against one, and still rides down archers that nobody stands in front of.

**Keepfall, played like the castle battle.** The second report from the hosted game was that Keepfall should simply play like the castle battle of the genre's community maps. So the mode was rebuilt to that game's rules, in this game's own terms. Every player starts in a walled fort with four keeps, the keeps muster one soldier that the faction decides, a player's own kills bring their ages, razed enemy buildings bring villagers who build the yards for everything else, nothing has a price, and a player is out with their last keep. The mode before it, with one keep, a choice of soldier and waystones that sped the muster, is gone; its keep's volley stayed and was fitted to a fort. Four keeps that shoot five arrows each left nearly half of the duels between bots without a winner in an hour, so each keep of a fort shoots two. Some 2,000 bot matches made the mode end and looked for a side of the map that wins, and found none: between Hard bots a duel takes about twenty-five minutes and a 4v4 a little over half an hour. Two things they could not settle. One soldier against another is close to all or nothing in a duel, so the four factions are not level there: Thornwood's archers and the Stormriders' outriders win 56 or 57 duels in a hundred and the Solari League's spears 41. And the side that loses its first player loses the match. Nobody has played it as a person yet.

**Next.** Shouts and signals for a team, and the economy at a glance. Between bots the factions are as level as these matches can tell; what is left there waits for people to play. The art is kept apart from the rules, so that the units' figures, or the whole renderer, can be swapped; whether model packs join the figures made in code is an open choice. After that, bots that wall their towns, campaigns and a map set in space, with more from [docs/DESIGN_RESEARCH.md](docs/DESIGN_RESEARCH.md). [docs/ROADMAP.md](docs/ROADMAP.md) has the full list with sizes and the files each item touches.
