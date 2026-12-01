"use client";

import { ChevronDown, Ellipsis } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useRef, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Button } from "./button";

export interface MenuAction {
  key: string;
  label: string;
  icon: ReactNode;
  onSelect?: () => void;
  /** Lien externe, ouvert dans un nouvel onglet. */
  href?: string;
  /** Action irréversible ou lourde : en rouge, séparée des autres en bas du menu. */
  destructive?: boolean;
  disabled?: boolean;
  testId?: string;
  /** L'action place le focus ailleurs (champ à remplir) : le menu ne le rend pas à son bouton en se fermant. */
  movesFocus?: boolean;
}

const ITEM = "flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0";

/**
 * Bouton « Actions » d'une page, à côté de son action principale : les actions secondaires dans un menu, les
 * destructrices en rouge à part. Sur téléphone, le bouton se réduit à une icône (libellé gardé pour l'accessibilité).
 */
export function ActionsMenu({ actions, disabled, testId, className }: {
  actions: MenuAction[];
  disabled?: boolean;
  testId?: string;
  className?: string;
}) {
  const keepFocus = useRef(false);
  if (actions.length === 0) return null;
  const regular = actions.filter((a) => !a.destructive);
  const destructive = actions.filter((a) => a.destructive);

  const item = (a: MenuAction) => (
    <DropdownMenu.Item
      key={a.key}
      asChild={!!a.href}
      disabled={a.disabled}
      data-testid={a.testId}
      onSelect={() => {
        keepFocus.current = !!a.movesFocus;
        a.onSelect?.();
      }}
      className={cn(ITEM, a.destructive ? "text-destructive data-[highlighted]:bg-destructive-soft" : "data-[highlighted]:bg-accent [&_svg]:text-muted-foreground")}
    >
      {a.href ? <a href={a.href} target="_blank" rel="noreferrer">{a.icon} {a.label}</a> : <>{a.icon} {a.label}</>}
    </DropdownMenu.Item>
  );

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="outline" disabled={disabled} aria-label={t("Actions")} data-testid={testId} className={cn("max-sm:w-11 max-sm:px-0 data-[state=open]:bg-accent", className)}>
          <Ellipsis className="sm:hidden" aria-hidden />
          <span className="max-sm:hidden">{t("Actions")}</span>
          <ChevronDown className="max-sm:hidden" aria-hidden />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          collisionPadding={16}
          onCloseAutoFocus={(e) => {
            if (keepFocus.current) e.preventDefault();
            keepFocus.current = false;
          }}
          className="z-50 min-w-56 max-w-[calc(100vw-2rem)] rounded-xl border bg-popover p-1 text-sm text-popover-foreground shadow-lg outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          {regular.map(item)}
          {regular.length > 0 && destructive.length > 0 && <DropdownMenu.Separator className="my-1 h-px bg-border" />}
          {destructive.map(item)}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
