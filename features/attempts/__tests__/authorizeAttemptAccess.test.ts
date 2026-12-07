import { describe, expect, it, vi } from "vitest";
import { authorizeAttemptAccess, canMutateAttempt } from "@/app/api/_lib/authorization";

function mockClient(handlers: {
  attempt?: { id: string; user_id: string; case_id?: string } | null;
  collaborator?: { user_id: string } | null;
  attemptError?: { message: string } | null;
  collabError?: { message: string } | null;
}) {
  return {
    from(table: string) {
      if (table === "attempts") {
        return {
          select() {
            return {
              eq() {
                return {
                  maybeSingle: async () => ({
                    data: handlers.attempt ?? null,
                    error: handlers.attemptError ?? null,
                  }),
                };
              },
            };
          },
        };
      }
      if (table === "attempt_collaborators") {
        return {
          select() {
            return {
              eq() {
                return {
                  eq() {
                    return {
                      maybeSingle: async () => ({
                        data: handlers.collaborator ?? null,
                        error: handlers.collabError ?? null,
                      }),
                    };
                  },
                };
              },
            };
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  } as any;
}

describe("authorizeAttemptAccess", () => {
  it("allows the owner and marks mutability", async () => {
    const access = await authorizeAttemptAccess(
      mockClient({ attempt: { id: "a1", user_id: "u1" } }),
      "a1",
      "u1",
      "student",
    );
    expect(access.allowed).toBe(true);
    expect(access.accessRole).toBe("owner");
    expect(canMutateAttempt(access)).toBe(true);
  });

  it("allows collaborators as read-only", async () => {
    const access = await authorizeAttemptAccess(
      mockClient({
        attempt: { id: "a1", user_id: "owner" },
        collaborator: { user_id: "c1" },
      }),
      "a1",
      "c1",
      "student",
    );
    expect(access.allowed).toBe(true);
    expect(access.accessRole).toBe("collaborator");
    expect(canMutateAttempt(access)).toBe(false);
  });

  it("rejects strangers", async () => {
    const access = await authorizeAttemptAccess(
      mockClient({
        attempt: { id: "a1", user_id: "owner" },
        collaborator: null,
      }),
      "a1",
      "stranger",
      "student",
    );
    expect(access.allowed).toBe(false);
  });

  it("skips collaborator check when disabled", async () => {
    const fromSpy = vi.fn((_table: string) => {
      throw new Error("should not query collaborators");
    });
    const client = {
      from(table: string) {
        if (table === "attempts") {
          return {
            select() {
              return {
                eq() {
                  return {
                    maybeSingle: async () => ({
                      data: { id: "a1", user_id: "owner" },
                      error: null,
                    }),
                  };
                },
              };
            },
          };
        }
        return fromSpy(table);
      },
    } as any;

    const access = await authorizeAttemptAccess(client, "a1", "c1", "student", {
      allowCollaboratorRead: false,
    });
    expect(access.allowed).toBe(false);
    expect(fromSpy).not.toHaveBeenCalled();
  });
});
