# Database

Generated from `backend/prisma/schema.prisma`. Triggers, checks and the partial index are at the end of the first migration.

```mermaid
erDiagram
  users ||--o| player_profiles : ""
  users ||--o{ refresh_tokens : ""
  users ||--o{ password_reset_tokens : ""
  users ||--o| wallets : ""
  wallets ||--o{ wallet_transactions : ""
  game_rounds |o--o{ wallet_transactions : ""
  bets |o--o{ wallet_transactions : ""
  game_rooms ||--o{ room_members : ""
  users ||--o{ room_members : ""
  game_rooms ||--o{ game_rounds : ""
  game_rounds ||--o| game_results : ""
  game_rounds ||--o{ bets : ""
  users ||--o{ bets : ""
  bets ||--o{ bet_selections : ""
  game_rounds ||--o{ game_history : ""
  users ||--o{ game_history : ""
  users ||--o| player_statistics : ""
  users ||--o{ player_achievements : ""
  achievements ||--o{ player_achievements : ""
  users ||--o{ notifications : ""
  users ||--o| admin_users : ""
  admin_roles ||--o{ admin_users : ""
  users {
    string id PK
    string email UK
    string username UK
    string password_hash
    userstatus status
    datetime last_seen_at
    datetime created_at
    datetime updated_at
  }
  player_profiles {
    string user_id PK, FK
    string display_name
    string avatar
    string bio
    datetime created_at
    datetime updated_at
  }
  refresh_tokens {
    string id PK
    string user_id FK
    string family_id
    string token_hash UK
    datetime expires_at
    datetime rotated_at
    datetime revoked_at
    datetime created_at
  }
  password_reset_tokens {
    string id PK
    string user_id FK
    string token_hash UK
    datetime expires_at
    datetime used_at
    datetime created_at
  }
  wallets {
    string id PK
    string user_id FK, UK
    bigint balance
    datetime created_at
    datetime updated_at
  }
  wallet_transactions {
    string id PK
    string wallet_id FK
    transactiontype type
    bigint amount
    bigint balance_after
    string reference UK
    string round_id FK
    string bet_id FK
    string note
    datetime created_at
  }
  game_rooms {
    string id PK
    string name UK
    string description
    roomcategory category
    roomstatus status
    int capacity
    string access_code
    json config
    datetime created_at
    datetime updated_at
  }
  room_members {
    string id PK
    string room_id FK
    string user_id FK
    datetime joined_at
    datetime left_at
  }
  game_rounds {
    string id PK
    string room_id FK
    int round_number
    roundstatus status
    json config
    string commitment
    string encrypted_seed
    datetime betting_opens_at
    datetime betting_closes_at
    datetime spin_starts_at
    datetime spin_ends_at
    datetime completes_at
    datetime completed_at
    datetime created_at
    datetime updated_at
  }
  game_results {
    string id PK
    string round_id FK, UK
    int winning_number
    int final_angle
    string revealed_seed
    datetime revealed_at
    datetime created_at
  }
  bets {
    string id PK
    string round_id FK
    string user_id FK
    betstatus status
    bigint total_amount
    bigint reward_amount
    string idempotency_key
    datetime confirmed_at
    datetime created_at
    datetime updated_at
  }
  bet_selections {
    string id PK
    string bet_id FK
    int number
    bigint amount
    datetime cancelled_at
    datetime created_at
  }
  game_history {
    string id PK
    string round_id FK
    string user_id FK
    int winning_number
    bigint total_bet
    bigint reward
    datetime collected_at
    datetime created_at
  }
  player_statistics {
    string user_id PK, FK
    int rounds_played
    int wins
    int losses
    bigint total_bet
    bigint total_reward
    bigint biggest_reward
    int current_streak
    int best_streak
    datetime created_at
    datetime updated_at
  }
  achievements {
    string code PK
    string name
    string description
    string icon
    string metric
    bigint threshold
    datetime created_at
  }
  player_achievements {
    string user_id FK
    string achievement_code FK
    datetime unlocked_at
  }
  notifications {
    string id PK
    string user_id FK
    string type
    string title
    string body
    datetime read_at
    datetime created_at
  }
  admin_roles {
    string id PK
    string name UK
    string_list permissions
    datetime created_at
  }
  admin_users {
    string user_id PK, FK
    string role_id FK
    datetime created_at
  }
  audit_logs {
    string id PK
    auditcategory category
    string action
    string actor_id
    string target_type
    string target_id
    json details
    string ip
    datetime created_at
  }
  system_settings {
    string key PK
    json value
    string updated_by
    datetime created_at
    datetime updated_at
  }
```
