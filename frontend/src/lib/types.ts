export type RoundStatus = 'WAITING' | 'BETTING_OPEN' | 'BETTING_LOCKED' | 'SPINNING' | 'RESULT_DECLARED' | 'COMPLETED';
export type RoomCategory = 'BEGINNER' | 'STANDARD' | 'ADVANCED' | 'PRIVATE';
export type RoomStatus = 'OPEN' | 'DISABLED' | 'CLOSED';

export interface Round {
  id: string;
  roomId: string;
  roundNumber: number;
  status: RoundStatus;
  commitment: string;
  chips: number[];
  multipliers: number[];
  maxBetPerRound: number;
  maxBetPerNumber: number;
  minPlayers: number;
  bonusChance: number;
  timings: { bettingMs: number; lockMs: number; spinMs: number; resultMs: number };
  bettingOpensAt: number | null;
  bettingClosesAt: number | null;
  spinStartsAt: number | null;
  spinEndsAt: number | null;
  completesAt: number | null;
  result: { winningNumber: number; finalAngle: number; chosenByAdmin: boolean; picture: number | null; pictureByAdmin: boolean } | null;
  revealedSeed: string | null;
}

export interface RecentResult {
  roundId: string;
  roundNumber: number;
  winningNumber: number;
  picture: number | null;
}

export interface Bet {
  id: string;
  roundId: string;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'WON' | 'LOST';
  totalAmount: number;
  rewardAmount: number;
  selections: { number: number; amount: number; multiplier: number; potentialReward: number }[];
}

export interface RoomState {
  serverTime: number;
  room: { id: string; name: string; category: RoomCategory; status: RoomStatus; capacity: number };
  round: Round | null;
  recentResults: RecentResult[];
  wheelOrder: number[];
  balance: number;
  pendingReward: { roundId: string; amount: number } | null;
  myBets: Bet[];
}

export interface PlayerSummary {
  userId: string;
  displayName: string;
  avatar: string;
}

export interface RoomSummary {
  id: string;
  name: string;
  description: string;
  category: RoomCategory;
  status: RoomStatus;
  capacity: number;
  requiresCode: boolean;
  activePlayers: number;
  seatsTaken: number;
  round: Round | null;
  recentResults: RecentResult[];
  chips: number[];
  multipliers: number[];
  bettingMs: number;
}

export interface Me {
  id: string;
  email: string;
  username: string;
  displayName: string;
  avatar: string;
  bio: string;
  createdAt: string;
  balance: number;
  statistics: {
    roundsPlayed: number;
    wins: number;
    losses: number;
    totalBet: number;
    totalReward: number;
    biggestReward: number;
    currentStreak: number;
    bestStreak: number;
  };
  admin: { role: string; permissions: string[] } | null;
  currentRoomId: string | null;
}

export interface Page<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; pages: number };
}
