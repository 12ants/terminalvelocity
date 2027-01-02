/**
 * How the daytime urban enemies and the street boss behave:
 *
 * - an office rat (human) hovers at polite "quick sync" range and kills with a boredom
 *   aura that drains stamina, slows movement, and ticks health once stamina is gone;
 *   taking a hit staggers him and interrupts the monologue;
 * - a power walker marches briskly in straight lines, accelerates into a charge when the
 *   walker steps into its lane, and shoves them hard with twin trekking poles;
 * - the huge man baby is a two-phase street boss: heavy bollard slams and telegraphed
 *   ground-shockwave stomps in phase 1, plus pathetic stamina-draining wails and
 *   all-fours crawl-charges that stun him if he slams into a wall in phase 2.
 *
 * Pure arithmetic over Enemy state and an optional EnemyStepEffects accumulator, tested
 * without a scene or physics world.
 */
import type { Enemy, EnemyKind, EnemyStepEffects, EnemyTarget } from './enemies';
import type { Intent } from './nightMinds';

export type DayKind = 'office_rat' | 'power_walker' | 'man_baby';

export const OFFICE_RAT = {
  walk: 1.7,
  pace: 3.4,
  notice: 14,
  loseRange: 26,
  /** Polite conversation distance where he stops pushing closer. */
  hoverRange: 3.0,
  /** Radius of the boredom aura, metres. */
  auraRange: 5.5,
  /** Stamina drained per second inside the aura. */
  staminaDrain: 28,
  /** Health drained per second once walker stamina is empty. */
  boredomDamage: 12,
  /** Walk-speed multiplier applied while inside the aura. */
  slowFactor: 0.55,
  /** Seconds he is staggered and silent after taking damage. */
  staggerSeconds: 2.5,
  strays: 38,
} as const;

export const POWER_WALKER = {
  march: 3.1,
  charge: 5.2,
  notice: 9.5,
  loseRange: 22,
  /** Half-angle of the forward lane cone that triggers a charge. */
  laneHalfAngle: 0.85,
  /** Horizontal shove speed (m/s) applied to the walker on pole contact. */
  shoveSpeed: 9,
  /** Seconds it continues past after landing a shove before turning back. */
  overshootSeconds: 1.5,
  strays: 44,
} as const;

export const MAN_BABY = {
  waddle: 2.0,
  crawl: 5.6,
  /** HP fraction below which Phase 2 meltdown attacks unlock. */
  phase2Share: 0.5,
  /** Distance within which a Tantrum Stomp telegraph begins. */
  stompRange: 12,
  /** Seconds foot is held high before slamming down. */
  stompTelegraph: 1.1,
  /** Ground shockwave radius, metres, and damage to a grounded walker. */
  stompShockRadius: 7.5,
  stompDamage: 24,
  /** Seconds between stomps. */
  stompCooldown: 8,
  /** Phase 2 pathetic wail duration, radius, stamina drain/s, and cooldown. */
  wailSeconds: 2.5,
  wailRange: 18,
  wailStaminaDrain: 26,
  wailCooldown: 14,
  /** Phase 2 all-fours tantrum crawl duration and wall-slam stun. */
  crawlSeconds: 3.5,
  stunSeconds: 2.2,
} as const;

const wrap = (radians: number) => Math.atan2(Math.sin(radians), Math.cos(radians));
const roll = (enemy: Enemy, salt: number) => {
  const value = Math.sin(enemy.id * 12.9898 + enemy.choices * 78.233 + salt * 37.719) * 43758.5453;
  return value - Math.floor(value);
};

export function isDayKind(kind: EnemyKind): kind is DayKind {
  return kind === 'office_rat' || kind === 'power_walker' || kind === 'man_baby';
}

const out: Intent = { heading: 0, speed: 0, closing: true };

export function thinkByDay(
  enemy: Enemy,
  target: EnemyTarget,
  bearing: number,
  distance: number,
  now: number,
  dt: number,
  effects?: EnemyStepEffects,
): Intent {
  out.heading = bearing;
  out.closing = true;

  if (enemy.mood === 'away') {
    out.heading = bearing + Math.PI + (enemy.id % 2 ? 0.5 : -0.5);
    out.closing = false;
    out.speed = enemy.kind === 'power_walker' ? POWER_WALKER.charge : OFFICE_RAT.pace;
    if (now >= enemy.moodUntil) {
      enemy.mood = 'roam';
      enemy.moodUntil = now;
    }
    return out;
  }

  if (enemy.mood === 'stunned') {
    out.speed = 0;
    out.closing = false;
    if (now >= enemy.moodUntil) {
      enemy.mood = enemy.kind === 'man_baby' ? 'hunt' : 'roam';
      enemy.moodUntil = now;
    }
    return out;
  }

  if (enemy.kind === 'office_rat') {
    if (enemy.mood === 'hunt') {
      if (distance > OFFICE_RAT.loseRange) {
        enemy.mood = 'roam';
        enemy.moodUntil = now;
      } else {
        // Inside the boredom aura: drain stamina, slow the walker, and tick HP once exhausted.
        if (distance <= OFFICE_RAT.auraRange && effects) {
          effects.staminaDrain += OFFICE_RAT.staminaDrain * dt;
          effects.boredomSlow = Math.min(effects.boredomSlow, OFFICE_RAT.slowFactor);
          effects.mumbling = true;
          if ((target.stamina ?? 0) <= 0) {
            effects.auraDamage += OFFICE_RAT.boredomDamage * dt;
          }
        }
        // Stops at polite conversation distance rather than pressing into the walker.
        out.speed = distance > OFFICE_RAT.hoverRange ? OFFICE_RAT.pace : 0;
        return out;
      }
    }
    if (distance < OFFICE_RAT.notice) {
      enemy.mood = 'hunt';
      enemy.moodUntil = now;
      out.speed = OFFICE_RAT.pace;
      return out;
    }
    if (now >= enemy.moodUntil) {
      enemy.choices += 1;
      enemy.moodUntil = now + 3 + roll(enemy, 1) * 5;
      enemy.roamHeading = distance > OFFICE_RAT.strays ? bearing + (roll(enemy, 2) - 0.5) * 1.6 : roll(enemy, 2) * Math.PI * 2;
    }
    const standing = roll(enemy, 3) < 0.25;
    out.heading = standing ? enemy.heading : enemy.roamHeading;
    out.speed = standing ? 0 : OFFICE_RAT.walk;
    out.closing = false;
    return out;
  }

  if (enemy.kind === 'power_walker') {
    if (enemy.mood === 'rush') {
      if (distance > POWER_WALKER.loseRange) {
        enemy.mood = 'roam';
        enemy.moodUntil = now;
      } else {
        out.speed = POWER_WALKER.charge;
        return out;
      }
    }
    // Never stands still on patrol: brisk continuous straight-line marching.
    const inLane = distance < POWER_WALKER.notice
      && Math.abs(wrap(bearing - enemy.heading)) < POWER_WALKER.laneHalfAngle;
    if (inLane) {
      enemy.mood = 'rush';
      enemy.moodUntil = now;
      out.speed = POWER_WALKER.charge;
      return out;
    }
    if (now >= enemy.moodUntil) {
      enemy.choices += 1;
      enemy.moodUntil = now + 6 + roll(enemy, 1) * 4;
      enemy.roamHeading = distance > POWER_WALKER.strays ? bearing + (roll(enemy, 2) - 0.5) * 1.2 : roll(enemy, 2) * Math.PI * 2;
    }
    out.heading = enemy.roamHeading;
    out.speed = POWER_WALKER.march;
    out.closing = false;
    return out;
  }

  // Pathetic, Huge Man Baby (two-phase street boss).
  const phase2 = enemy.hp <= enemy.maxHp * MAN_BABY.phase2Share;

  if (enemy.mood === 'stomp') {
    out.speed = 0;
    out.closing = false;
    if (now >= enemy.moodUntil) {
      // Tantrum stomp lands: ground shockwave hits grounded walkers and dislodges props.
      enemy.mood = 'hunt';
      enemy.nextSpecialAt = now + MAN_BABY.stompCooldown;
      if (effects) {
        effects.stomped = true;
        effects.stompAt = { x: enemy.x, z: enemy.z, radius: MAN_BABY.stompShockRadius };
        if (distance <= MAN_BABY.stompShockRadius && target.grounded !== false) {
          effects.stompDamage += MAN_BABY.stompDamage;
        }
      }
    }
    return out;
  }

  if (enemy.mood === 'wail') {
    out.speed = 0;
    out.closing = false;
    if (effects) {
      effects.wailing = true;
      if (distance <= MAN_BABY.wailRange) {
        effects.staminaDrain += MAN_BABY.wailStaminaDrain * dt;
        effects.boredomSlow = Math.min(effects.boredomSlow, 0.72);
      }
    }
    if (now >= enemy.moodUntil) {
      enemy.mood = 'rush';
      enemy.moodUntil = now + MAN_BABY.crawlSeconds;
      enemy.roamHeading = bearing;
      enemy.nextSpecialAt = now + MAN_BABY.wailCooldown;
    }
    return out;
  }

  if (enemy.mood === 'rush') {
    // Phase 2 all-fours tantrum crawl: commits mostly straight ahead.
    out.heading = enemy.roamHeading;
    out.speed = MAN_BABY.crawl;
    out.closing = false;
    if (now >= enemy.moodUntil) {
      enemy.mood = 'hunt';
      enemy.moodUntil = now;
    }
    return out;
  }

  // Default hunt: trigger Phase 2 meltdown wail or Phase 1 tantrum stomp when ready.
  if (phase2 && now >= enemy.nextSpecialAt && distance <= MAN_BABY.wailRange) {
    enemy.mood = 'wail';
    enemy.moodUntil = now + MAN_BABY.wailSeconds;
    out.speed = 0;
    out.closing = false;
    return out;
  }
  if (distance <= MAN_BABY.stompRange && now >= enemy.nextSpecialAt) {
    enemy.mood = 'stomp';
    enemy.moodUntil = now + MAN_BABY.stompTelegraph;
    out.speed = 0;
    out.closing = false;
    return out;
  }

  out.speed = MAN_BABY.waddle;
  return out;
}

export function afterHittingDay(enemy: Enemy, now: number, effects?: EnemyStepEffects): void {
  if (enemy.kind === 'power_walker') {
    if (effects) {
      effects.shoveX += Math.sin(enemy.heading) * POWER_WALKER.shoveSpeed;
      effects.shoveZ += Math.cos(enemy.heading) * POWER_WALKER.shoveSpeed;
      effects.poleJab = true;
    }
    // Overshoots briefly after shoving the walker aside.
    enemy.mood = 'away';
    enemy.moodUntil = now + POWER_WALKER.overshootSeconds;
  }
}

export function afterHurtDay(enemy: Enemy, now: number): void {
  if (enemy.kind === 'office_rat') {
    enemy.mood = 'stunned';
    enemy.moodUntil = now + OFFICE_RAT.staggerSeconds;
  } else if (enemy.kind === 'power_walker' && enemy.mood !== 'away') {
    enemy.mood = 'rush';
    enemy.moodUntil = now;
  } else if (enemy.kind === 'man_baby' && enemy.hp <= enemy.maxHp * MAN_BABY.phase2Share && enemy.mood === 'hunt') {
    // Crossing into Phase 2 triggers an immediate meltdown wail if not already mid-special.
    enemy.nextSpecialAt = Math.min(enemy.nextSpecialAt, now);
  }
}

/** Called when a daytime enemy is stopped against a wall mid-move. */
export function onBlockedDay(enemy: Enemy, now: number): boolean {
  if (enemy.kind === 'man_baby' && enemy.mood === 'rush') {
    enemy.mood = 'stunned';
    enemy.moodUntil = now + MAN_BABY.stunSeconds;
    return true;
  }
  return false;
}
