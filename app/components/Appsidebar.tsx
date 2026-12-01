// app/components/Appsidebar.tsx   (replaces the game sidebar)
"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useUser } from "@clerk/nextjs";
import {
  AudioWaveform,
  Guitar,
  Home,
  ListMusic,
  Loader2,
  Music2,
  PlusCircle,
  Settings,
  Star,
  Trash2,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { Id } from "@/convex/_generated/dataModel";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { useSongActions, useSongList } from "@/hooks/useSongs";

const NAV_ITEMS = [
  { href: "/", label: "Home", icon: Home },
  { href: "/songs/new", label: "New song", icon: PlusCircle },
  { href: "/songs/new-heavy", label: "Heavy & electronic", icon: Zap },
  { href: "/songs/new-instrumental", label: "Instrumental", icon: Guitar },
  { href: "/soundtrack", label: "Soundtrack", icon: AudioWaveform },
  { href: "/songs", label: "My songs", icon: ListMusic },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

const CUT =
  "polygon(0 0, calc(100% - 10px) 0, 100% 10px, 100% 100%, 10px 100%, 0 calc(100% - 10px))";

function GroupLabel({ children }: { children: string }) {
  return (
    <SidebarGroupLabel className="font-mono text-[10px] uppercase tracking-[0.3em] text-fuchsia-400/90">
      {children}
    </SidebarGroupLabel>
  );
}

function Note({ children }: { children: string }) {
  return (
    <p className="px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-white/40">
      {children}
    </p>
  );
}

export function AppSidebar() {
  const { user, isSignedIn } = useUser();
  const pathname = usePathname();
  const { isMobile, setOpenMobile } = useSidebar();
  const router = useRouter();
  const songs = useSongList();
  const actions = useSongActions();
  const [songToDelete, setSongToDelete] = useState<{
    id: Id<"songs">;
    title: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  if (!isSignedIn) return null;

  const confirmDelete = async () => {
    if (!songToDelete || deleting) return;
    const { id, title } = songToDelete;
    setDeleting(true);
    const ok = await actions.remove(id);
    setDeleting(false);
    if (!ok) return; // the hook already toasted the error
    setSongToDelete(null);
    toast.success(`Deleted “${title}”`);
    // Don't leave the user staring at a song that no longer exists.
    if (pathname === `/songs/${id}`) router.push("/songs");
  };

  const closeOnMobile = () => {
    if (isMobile) setOpenMobile(false);
  };

  const recent = songs?.slice(0, 8) ?? [];

  return (
    <Sidebar>
      <SidebarHeader className="relative overflow-hidden border-b border-cyan-400/20 p-0">
        <div aria-hidden className="cyber-noise" />
        <div aria-hidden className="cyber-scanlines" />
        <div aria-hidden className="cyber-beam" />
        <div className="relative z-10 flex items-center gap-3 px-4 py-4">
          <Music2 className="size-8 text-cyan-300 drop-shadow-[0_0_10px_var(--accent-400)]" />
          <div>
            <p className="text-sm font-black uppercase leading-tight tracking-wide">
              <span
                className="text-cyan-300"
                style={{ textShadow: "0 0 8px currentColor" }}
              >
                Song
              </span>{" "}
              <span
                className="text-fuchsia-400"
                style={{ textShadow: "0 0 8px currentColor" }}
              >
                Writer
              </span>
            </p>
            <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-white/50">
              Chords + lyrics
            </p>
          </div>
        </div>
      </SidebarHeader>

      <SidebarContent className="bg-transparent">
        <SidebarGroup>
          <GroupLabel>Menu</GroupLabel>
          <SidebarMenu>
            {NAV_ITEMS.map(({ href, label, icon: Icon }) => (
              <SidebarMenuItem key={href}>
                <SidebarMenuButton
                  asChild
                  isActive={pathname === href}
                  className="cyber-nav"
                >
                  <Link href={href} onClick={closeOnMobile}>
                    <Icon size={16} />
                    <span>{label}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>

        <SidebarGroup>
          <GroupLabel>Recent songs</GroupLabel>
          <SidebarMenu>
            {songs === undefined && <Note>Loading…</Note>}
            {songs !== undefined && recent.length === 0 && (
              <Note>No songs yet</Note>
            )}
            {recent.map((s) => (
              <SidebarMenuItem key={s._id}>
                <SidebarMenuButton
                  asChild
                  isActive={pathname === `/songs/${s._id}`}
                  className="cyber-nav"
                >
                  <Link href={`/songs/${s._id}`} onClick={closeOnMobile}>
                    {s.status === "generating" ? (
                      <Loader2 size={16} className="animate-spin" />
                    ) : s.isFavorite ? (
                      <Star
                        size={16}
                        className="fill-current text-yellow-400"
                      />
                    ) : (
                      <Music2 size={16} />
                    )}
                    <span className="truncate">{s.title}</span>
                  </Link>
                </SidebarMenuButton>
                <SidebarMenuAction
                  showOnHover
                  aria-label={`Delete ${s.title}`}
                  title="Delete song"
                  className="text-white/50 hover:bg-red-500/15 hover:text-red-400"
                  onClick={() => setSongToDelete({ id: s._id, title: s.title })}
                >
                  <Trash2 />
                </SidebarMenuAction>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="p-3">
        {user && (
          <div
            style={{ clipPath: CUT }}
            className="relative flex items-center gap-3 border border-fuchsia-400/40 bg-black/60 px-3 py-2"
          >
            <div aria-hidden className="cyber-scanlines" />
            <div className="relative min-w-0">
              <p className="truncate text-xs font-bold uppercase tracking-wide text-white">
                {user.fullName ?? user.username}
              </p>
              <p className="truncate font-mono text-[10px] text-cyan-300/70">
                {user.primaryEmailAddress?.emailAddress}
              </p>
            </div>
          </div>
        )}
      </SidebarFooter>

      <AlertDialog
        open={songToDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setSongToDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{songToDelete?.title}”?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the song and its chord chart for good.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              onClick={(e) => {
                e.preventDefault(); // keep the dialog open until the delete finishes
                void confirmDelete();
              }}
            >
              {deleting ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Sidebar>
  );
}
