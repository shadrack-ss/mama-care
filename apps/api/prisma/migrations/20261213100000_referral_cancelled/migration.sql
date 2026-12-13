-- A referral can be withdrawn by the sending facility before the mother arrives.
ALTER TYPE "ReferralState" ADD VALUE IF NOT EXISTS 'CANCELLED';
