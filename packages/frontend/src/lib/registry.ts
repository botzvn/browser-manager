import React from "react";

import { applyFeatureGates } from "./featureGate";

import type { ElementType, ReactNode } from "react";
import type { FeatureGateMap } from "./featureGate";

export interface MenuItem {
  active?: boolean;
  alwaysShow?: boolean;
  badge?: string;
  icon: ElementType;
  label: string;
  path?: string;
  permissions?: string[];
  section?: string;
  visibility?: "hidden" | "teaser" | "visible";
}

export interface ExtensionRoute {
  children?: ExtensionRoute[];
  element: ReactNode;
  index?: boolean;
  layout?: "main" | "empty";
  path: string;
}

export interface BrandConfig {
  icon?: ElementType;
  subtitle?: string;
  title: string;
  titleAccent?: string;
}

export interface AuthStateResult {
  isLoggedIn: boolean;
  tier: string | null;
  token?: string | null;
}

type RegistryListener = () => void;
type SlotComponent = React.ComponentType<any>;

class FrontendRegistry {
  private menuItems: MenuItem[] = [];
  private routes: ExtensionRoute[] = [];
  private brand: BrandConfig | null = null;
  private rawPermissions: string[] = [];
  private activePermissions: string[] = [];
  private defaultPath: string = '/profiles';
  private featureGates: FeatureGateMap | null = null;
  private AuthWrapper?: React.ElementType;
  private listeners: Set<RegistryListener> = new Set();
  private slots: Map<string, SlotComponent> = new Map();

  private authStateResolver: () => AuthStateResult = () => ({
    isLoggedIn: false,
    tier: "opensource", // Default to "opensource" in core edition to unlock all options without auth,
  });

  setDefaultPath(path: string) {
    this.defaultPath = path;
    this.notify();
  }

  getDefaultPath(): string {
    return this.defaultPath;
  }

  setAuthStateResolver(resolver: () => AuthStateResult) {
    this.authStateResolver = resolver;
  }

  getAuthState(): AuthStateResult {
    return this.authStateResolver();
  }

  setAuthWrapper(wrapper: React.ElementType) {
    this.AuthWrapper = wrapper;
  }

  getAuthWrapper() {
    return this.AuthWrapper || (({ children }: { children: ReactNode }) => children);
  }

  subscribe(listener: RegistryListener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify() {
    this.listeners.forEach((l) => l());
  }

  /**
   * Nhận featureGates từ server và re-apply lên raw permissions hiện tại.
   * Gọi trước setPermissions, hoặc sau nếu gates đến muộn hơn.
   */
  setFeatureGates(gates: FeatureGateMap | null) {
    this.featureGates = gates;
    this.activePermissions = applyFeatureGates(this.rawPermissions, gates);
    this.notify();
  }

  /**
   * Set permissions thô từ server. Feature gates sẽ được apply tự động.
   * Effective permissions = permissions ∩ (UI_VERSION >= gate.minUiVersion).
   */
  setPermissions(permissions: string[]) {
    this.rawPermissions = permissions;
    this.activePermissions = applyFeatureGates(permissions, this.featureGates);
    this.notify();
  }

  hasPermission(requiredPermissions?: string[]) {
    if (!requiredPermissions || requiredPermissions.length === 0) return true;
    if (!this.activePermissions || this.activePermissions.length === 0) return false;
    if (this.activePermissions.includes("!*")) return false;

    const matchSingle = (required: string): boolean => {
      if (this.activePermissions.includes("!" + required)) return false;
      const colonIdx = required.indexOf(":");
      if (colonIdx > 0) {
        const resourceWildcardDeny = "!" + required.substring(0, colonIdx) + ":*";
        if (this.activePermissions.includes(resourceWildcardDeny)) return false;
      }

      if (this.activePermissions.includes("*")) return true;
      if (this.activePermissions.includes(required)) return true;
      if (colonIdx > 0) {
        const resourceWildcard = required.substring(0, colonIdx) + ":*";
        if (this.activePermissions.includes(resourceWildcard)) return true;
      }
      return false;
    };

    return requiredPermissions.some((required) => matchSingle(required));
  }

  registerMenuItem(item: MenuItem) {
    this.menuItems.push(item);
    this.notify();
  }

  registerRoute(route: ExtensionRoute) {
    this.routes.push(route);
    this.notify();
  }

  /**
   * Đăng ký một UI component vào slot.
   * Pro gọi trong registerProModules(), core gọi renderSlot() để render.
   * Nếu slot chưa được đăng ký, renderSlot() trả về null.
   */
  registerSlot(name: string, component: SlotComponent): void {
    this.slots.set(name, component);
    this.notify();
  }

  hasSlot(name: string): boolean {
    return this.slots.has(name);
  }

  /**
   * Render slot theo tên, truyền props vào component.
   * Trả về null nếu slot chưa được đăng ký (hành vi mặc định của core build).
   */
  renderSlot(name: string, props?: Record<string, any>): ReactNode {
    const Comp = this.slots.get(name);
    if (!Comp) return null;
    return React.createElement(Comp, props ?? {});
  }

  setBrand(brand: BrandConfig) {
    this.brand = brand;
    this.notify();
  }

  getMenuItems() {
    return this.menuItems;
  }

  getRoutes() {
    return this.routes;
  }

  getBrand() {
    return this.brand;
  }
}

export const registry = new FrontendRegistry();
