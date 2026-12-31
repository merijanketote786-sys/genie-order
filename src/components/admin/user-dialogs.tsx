import { publicOrigin } from "@/lib/test-site";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createAppUser, sendPasswordReset, setUserPassword, type AdminUserRow } from "@/lib/admin.functions";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, KeyRound, Loader2, Mail, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

export function CreateUserDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [usePhone, setUsePhone] = useState(false);
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"admin" | "staff">("staff");
  const qc = useQueryClient();

  const create = useMutation({
    mutationFn: (invite: boolean) =>
      createAppUser({
        data: {
          email: usePhone ? undefined : email,
          phone: usePhone ? email : undefined,
          fullName,
          role,
          invite,
          password: invite ? undefined : password,
          redirectTo: `${publicOrigin()}/reset-password`,
        },
      }),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(res.message);
        setEmail("");
        setFullName("");
        setPassword("");
        void qc.invalidateQueries({ queryKey: ["admin-users"] });
        void qc.invalidateQueries({ queryKey: ["admin-stats"] });
        onClose();
      } else toast.error(res.message);
    },
    onError: () => toast.error("Could not create user."),
  });

  return (
    <Dialog open={open} onOpenChange={(v) => (!v ? onClose() : null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display">Create new user</DialogTitle>
          <DialogDescription>
            Set the password yourself, or send an invite email so the user can create their own password.
            Staff without an email can be added with a mobile number — they will sign in with that number and password.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="flex gap-2">
            {(["Email", "Mobile number"] as const).map((m) => (
              <Button
                key={m}
                type="button"
                variant={(m === "Mobile number") === usePhone ? "default" : "outline"}
                className="h-9 flex-1 text-xs"
                onClick={() => setUsePhone(m === "Mobile number")}
              >
                {m}
              </Button>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="nu-email">{usePhone ? "Mobile number" : "Email"}</Label>
            <Input
              id="nu-email"
              type={usePhone ? "tel" : "email"}
              inputMode={usePhone ? "tel" : undefined}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={usePhone ? "03001234567" : "user@example.com"}
              className="h-11"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="nu-name">Full name</Label>
            <Input
              id="nu-name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Name"
              className="h-11"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="nu-pw">
              {usePhone ? "Password (required)" : "Password (leave blank to send an invite)"}
            </Label>
            <Input
              id="nu-pw"
              type="text"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              className="h-11"
            />
          </div>
          <div className="space-y-1.5">
            <Label>Role</Label>
            <div className="flex gap-2">
              {(["staff", "admin"] as const).map((r) => (
                <Button
                  key={r}
                  type="button"
                  variant={role === r ? "default" : "outline"}
                  className="h-10 flex-1 text-xs capitalize"
                  onClick={() => setRole(r)}
                >
                  {r}
                </Button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            className="h-11 flex-1 gap-2"
            disabled={create.isPending || !email || password.length < 8}
            onClick={() => create.mutate(false)}
          >
            {create.isPending ? <Loader2 className="size-4 animate-spin" /> : <UserPlus className="size-4" />}
            Create user
          </Button>
          {!usePhone && (
            <Button
              variant="outline"
              className="h-11 flex-1 gap-2"
              disabled={create.isPending || !email}
              onClick={() => create.mutate(true)}
            >
              <Mail className="size-4" /> Send invite
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function PasswordDialog({ user, onClose }: { user: AdminUserRow | null; onClose: () => void }) {
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);

  const save = useMutation({
    mutationFn: (input: { userId: string; password: string }) => setUserPassword({ data: input }),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(res.message);
        setPassword("");
        onClose();
      } else toast.error(res.message);
    },
    onError: () => toast.error("Could not set password."),
  });

  const reset = useMutation({
    mutationFn: (userId: string) =>
      sendPasswordReset({
        data: { userId, redirectTo: `${publicOrigin()}/reset-password` },
      }),
    onSuccess: (res) => (res.ok ? toast.success(res.message) : toast.error(res.message)),
    onError: () => toast.error("Could not send email."),
  });

  return (
    <Dialog open={user !== null} onOpenChange={(open) => (!open ? onClose() : null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display">Manage password</DialogTitle>
          <DialogDescription>
            {user?.email} — the old password is not visible to anyone, it is encrypted and secure.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label htmlFor="new-pw">New password</Label>
          <div className="relative">
            <Input
              id="new-pw"
              type={show ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              className="h-11 pr-11"
              autoComplete="new-password"
            />
            <button
              type="button"
              onClick={() => setShow((v) => !v)}
              aria-label={show ? "Hide password" : "Show password"}
              className="absolute inset-y-0 right-0 grid w-11 place-items-center text-muted-foreground hover:text-foreground"
            >
              {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            className="h-11 flex-1 gap-2"
            disabled={password.length < 8 || save.isPending || !user}
            onClick={() => user && save.mutate({ userId: user.id, password })}
          >
            {save.isPending ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
            Set password
          </Button>
          <Button
            variant="outline"
            className="h-11 flex-1 gap-2"
            disabled={reset.isPending || !user?.email}
            onClick={() => user?.email && reset.mutate(user.id)}
          >
            {reset.isPending ? <Loader2 className="size-4 animate-spin" /> : <Mail className="size-4" />}
            Send reset link
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
