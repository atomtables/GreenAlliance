import type { User } from '$lib/types/types';
import type { TeamConfiguration } from '$lib/configuration';

type Session = {
  id: string;
  userId: string;
  expiresAt: Date;
};

declare global {
  namespace App {
    interface Locals {
      user: User | null;
      session: Session | null;
      configuration: TeamConfiguration;
    }

    interface PageData {
      user: User | null;
      session: Session | null;
      configuration: TeamConfiguration;
    }

    interface Error {
      message: string;
    }
  }
}

export {};
