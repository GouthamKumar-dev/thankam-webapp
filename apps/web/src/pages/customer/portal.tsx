import { LocalizationProvider, DatePicker } from "@mui/x-date-pickers";
import { AdapterDateFns } from "@mui/x-date-pickers/AdapterDateFns";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  FileText,
  Mail,
  MapPin,
  SendHorizontal,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Trash2,
  User,
  UserRound,
  Users,
  X,
} from "lucide-react";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { CustomerFooter, CustomerHeader } from "./customer-layout";
import { useCustomerAccount } from "./customer-account";
import { CustomerMenu, CustomerMenuSummary, VegNonVegIcon, type CatalogItem } from "./customer-menu";
import { toast } from "sonner";
import { FormDialog } from "@/components/common/form-dialog";
import {
  LocationPinMap,
  type LocationPinValue,
} from "@/components/common/location-pin-map";
import { Input } from "@/components/ui/input";
import { LuxurySelect } from "@/components/ui/luxury-select";
import { Textarea } from "@/components/ui/textarea";
import { CategoryNode } from "@/features/categories/categories.service";
import { QuotationPayload } from "@/features/quotations/quotations.service";
import { customerPortalService } from "@/features/customer-portal/customer-portal.service";
import { cn } from "@/utils/cn";
import { isVegDish } from "@/utils/dietary";
import { normalizeItemSearch } from "@/utils/item-search";
import { toMediaUrl } from "@/utils/media-url";

/* ─── Types ──────────────────────────────────────────────────── */

type CustomerForm = {
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  customerAddress: string;
  alternateName?: string;
  alternatePhone?: string;
  eventDate: string;
  eventType: string;
  venue: string;
  guestCount: string;
  notes: string;
};

/* ─── Constants ──────────────────────────────────────────────── */

const DEFAULT_GST = 5;
const CUSTOMER_PORTAL_OTP_LENGTH = 4;
const CUSTOMER_PORTAL_CART_KEY = "customer_portal_cart";

const EVENT_TYPE_OPTIONS = [
  "Grand Wedding (Vivaham)",
  "Engagement & Betrothal (Nischayam)",
  "Wedding Reception",
  "Nikkah & Malabar Feast",
  "Christian Holy Matrimony & Reception",
  "Traditional Kerala Sadya Feast",
  "House Warming (Grihapravesham)",
  "Milestone Birthday & Jubilee",
  "Baby Shower & Naming Ceremony (Choroonu / Noolukettu)",
  "Corporate Conference & Annual Gala",
  "Cultural & Temple Festival Feast",
  "Anniversary Celebration",
  "Cocktail, Mocktail & Sangeet Evening",
  "Intimate Family Gathering",
  "Memorial / Prayer Gathering",
  "Other Special Celebration",
];

const VENUE_OPTIONS = [
  "Home / Tharavadu / Private Residence",
  "Convention Center / Grand Hall",
  "Auditorium / Kalyana Mandapam",
  "Luxury Hotel / Ballroom",
  "Heritage Palace / Resort",
  "Beachfront / Lakefront Waterfront Venue",
  "Temple Auditorium / Temple Premises",
  "Church Parish Hall / Community Center",
  "Open Lawn / Garden Ground",
  "Club House / Party Hall",
  "Outdoor Thattukada & Live Counter Setup",
  "Corporate Campus / Office",
  "Other Custom Venue",
];

const NON_FOOD_CATEGORIES = new Set([
  "Stage Decoration",
  "Seating & Furniture",
  "Audio & Visual",
  "Hospitality & Service",
  "Photography & Media",
]);

/* ─── Thankam Food Helpers ────────────────────────────────────── */

function isVegItem(item: CatalogItem): boolean {
  return isVegDish(item.name, `${item.topCategory} ${item.subCategory} ${item.leafCategory} ${item.categoryPath}`);
}

function getItemDescription(item: CatalogItem): string | undefined {
  const n = item.name.toLowerCase();
  if (n.includes("sadya") || n.includes("sadhya")) {
    return "Grand plantain leaf feast prepared with pure ghee, Parippu, Sambar, Avial, Thoran, Olan and 2 payasams.";
  }
  if (n.includes("biriyani") || n.includes("biryani")) {
    return "Slow-cooked fragrant kaima rice dum biryani steeped in Malabar spices, served with dates pickle and raita.";
  }
  if (n.includes("payasam") || n.includes("pradhaman")) {
    return "Traditional Kerala sweet dessert slow-simmered in rich condensed milk, cardamoms and ghee cashew nuts.";
  }
  if (n.includes("chicken")) {
    return "Tender cuts prepared with authentic Kerala shallots, curry leaves, cracked black pepper and coconut oil.";
  }
  if (n.includes("beef")) {
    return "Slow-roasted tender meat chunks tossed with crunchy coconut slivers, garlic and Malabar spices.";
  }
  if (n.includes("fish") || n.includes("prawn")) {
    return "Fresh coastal catch cooked to golden perfection with turmeric, crushed chili and kokum essence.";
  }
  if (n.includes("appam") || n.includes("porotta")) {
    return "Freshly made hot bread with crisp lacy edges, ideal accompaniment for rich curries and gravies.";
  }
  return undefined;
}

const OTP_RESEND_TARGET_KEY = "thankam_customer_otp_resend_until";
const OTP_SESSION_KEY = "thankam_customer_otp_session";

const getRemainingResendCooldown = () => {
  if (typeof window === "undefined") return 0;
  try {
    const raw = sessionStorage.getItem(OTP_RESEND_TARGET_KEY);
    if (!raw) return 0;
    const target = Number(raw);
    const diff = Math.ceil((target - Date.now()) / 1000);
    return diff > 0 ? diff : 0;
  } catch {
    return 0;
  }
};

export function CustomerPortalPage({ signInPage = false }: { signInPage?: boolean } = {}) {
  const navigate = useNavigate();
  const { token: accessToken, profile, authenticatedPhone, signIn, updateProfile } = useCustomerAccount();
  const isAuthenticated = Boolean(accessToken);
  const [catalogTree, setCatalogTree] = useState<CategoryNode[]>([]);
  const [companyLogo, setCompanyLogo] = useState("");
  const [companyName, setCompanyName] = useState("Thankam Events");
  const [search, setSearch] = useState("");
  const [foodTypeFilter, setFoodTypeFilter] = useState<"ALL" | "VEG" | "NON_VEG">("ALL");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);

  // Selected dishes set (dish ID -> 1)
  const [selectedQty, setSelectedQty] = useState<Record<string, number>>(() => readPersistedCart());

  const [activeSubCategory, setActiveSubCategory] = useState("");
  const [activeLeafCategory, setActiveLeafCategory] = useState("");

  const [showCartModal, setShowCartModal] = useState(false);
  const [showCheckout, setShowCheckout] = useState(false);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [authRedirectTarget, setAuthRedirectTarget] = useState<"quotation" | "agreement" | "cart">(() =>
    new URLSearchParams(window.location.search).get("next") === "agreement" ? "agreement" : "quotation",
  );
  const [authLoading, setAuthLoading] = useState(false);
  const [authPhone, setAuthPhone] = useState("");
  const [adminPhoneAlert, setAdminPhoneAlert] = useState(false);
  const [authOtp, setAuthOtp] = useState("");
  const [authName, setAuthName] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authOtpRequested, setAuthOtpRequested] = useState(false);
  const [authExistingCustomer, setAuthExistingCustomer] = useState(true);
  const [resendCooldown, setResendCooldown] = useState(() => getRemainingResendCooldown());
  const [editingQuotationId, setEditingQuotationId] = useState<string | null>(null);

  const otpInputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const datePickerContainerRef = useRef<HTMLDivElement | null>(null);
  const cartDialogRef = useRef<HTMLDivElement>(null);
  const cartOpenerRef = useRef<HTMLElement | null>(null);

  const [hasAlternateContact, setHasAlternateContact] = useState(false);
  const [hasAddress, setHasAddress] = useState(false);

  const [form, setForm] = useState<CustomerForm>({
    customerName: "",
    customerPhone: "",
    customerEmail: "",
    customerAddress: "",
    alternateName: "",
    alternatePhone: "",
    eventDate: "",
    eventType: "",
    venue: "",
    guestCount: "100",
    notes: "",
  });

  const [locationPin, setLocationPin] = useState<LocationPinValue | null>(null);
  const [customVenueName, setCustomVenueName] = useState("");

  useEffect(() => {
    if (!showCartModal) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    cartDialogRef.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [showCartModal]);

  /* Outside click dismiss for calendar */
  useEffect(() => {
    if (!isCalendarOpen) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (
        datePickerContainerRef.current?.contains(target) ||
        target.closest(".MuiPickersPopper-root") ||
        target.closest(".MuiPickersLayout-root") ||
        target.closest(".MuiDateCalendar-root")
      ) {
        return;
      }
      setIsCalendarOpen(false);
    };
    window.addEventListener("pointerdown", handlePointerDown, true);
    return () => window.removeEventListener("pointerdown", handlePointerDown, true);
  }, [isCalendarOpen]);

  /* ── Load Catalog & Branding ── */
  useEffect(() => {
    if (!signInPage) {
      setLoading(true);
      void customerPortalService
        .catalog()
        .then(setCatalogTree)
        .catch(() => toast.error("Unable to load catalog"))
        .finally(() => setLoading(false));
    }

    void customerPortalService
      .websiteContent()
      .then((res) => {
        const c = res.company;
        if (c?.logoUrl) setCompanyLogo(toMediaUrl(c.logoUrl));
        if (c?.name) setCompanyName(c.name);
      })
      .catch(() => null);
  }, [signInPage]);

  /* URL query param checks */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("auth") === "1") setAuthModalOpen(true);
    if (params.get("cart") === "1") setShowCartModal(true);
    const editId = params.get("edit");
    if (editId) {
      if (accessToken) {
        void customerPortalService.myQuotationById(accessToken, editId).then((q) => {
          setEditingQuotationId(editId);
          setForm({
            customerName: q.customerName ?? "",
            customerPhone: q.customerPhone ?? "",
            customerEmail: q.customerEmail ?? "",
            customerAddress: q.customerAddress ?? "",
            eventDate: q.eventDate ? q.eventDate.split("T")[0] : "",
            eventType: q.eventType ?? "",
            venue: (q.venue ?? "").includes(" — ") ? (q.venue ?? "").split(" — ")[0].trim() : (q.venue ?? ""),
            guestCount: String(q.guestCount ?? "100"),
            notes: q.notes ?? "",
          });
          if ((q.venue ?? "").includes(" — ")) {
            setCustomVenueName((q.venue ?? "").split(" — ").slice(1).join(" — ").trim());
          } else {
            setCustomVenueName("");
          }
          const preCart: Record<string, number> = {};
          for (const item of q.items ?? []) {
            if (item.itemId) preCart[item.itemId] = 1;
          }
          setSelectedQty(preCart);
          setShowCartModal(true);
        });
      }
    }
  }, []);

  /* Restore active OTP verification session if tab was refreshed or returned from recent apps */
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const saved = sessionStorage.getItem(OTP_SESSION_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.phone && /^\d{10}$/.test(parsed.phone)) {
          setAuthPhone(parsed.phone);
          if (parsed.existingCustomer !== undefined) {
            setAuthExistingCustomer(Boolean(parsed.existingCustomer));
          }
          if (!signInPage && parsed.returnToCheckout === true) {
            setAuthRedirectTarget("cart");
            setShowCartModal(false);
          }
          setAuthOtpRequested(true);
          setAuthModalOpen(true);
          setResendCooldown(getRemainingResendCooldown());
        }
      }
    } catch {
      /* ignore */
    }
  }, [signInPage]);

  /* Persist Cart */
  useEffect(() => {
    if (typeof window === "undefined") return;
    localStorage.setItem(CUSTOMER_PORTAL_CART_KEY, JSON.stringify(selectedQty));
  }, [selectedQty]);

  useEffect(() => {
    if (!accessToken) return;
    if (profile.email) setAuthEmail(profile.email);
    setForm((previous) => ({
      ...previous,
      customerName: previous.customerName || profile.name,
      customerPhone: previous.customerPhone || authenticatedPhone,
      customerEmail: previous.customerEmail || profile.email,
    }));
  }, [accessToken, profile.name, profile.email, authenticatedPhone]);

  /* Flatten all food items */
  const allItems = useMemo(() => flattenCatalogItems(catalogTree), [catalogTree]);

  /* Subcategories (e.g. Traditional Kerala Sadya vs General Feast Menu) */
  const subCategories = useMemo(() => {
    return Array.from(new Set(allItems.map((i) => i.subCategory)));
  }, [allItems]);

  useEffect(() => {
    if (subCategories.length === 0) return;
    if (!subCategories.includes(activeSubCategory)) {
      setActiveSubCategory(subCategories[0]);
      setActiveLeafCategory("");
    }
  }, [subCategories, activeSubCategory]);

  /* Leaf categories within active subcategory (e.g. Starters, Biryani, Curries, Payasam) */
  const leafSubCategories = useMemo(() => {
    if (!activeSubCategory) return [];
    return Array.from(
      new Set(
        allItems
          .filter((i) => i.subCategory === activeSubCategory)
          .map((i) => i.leafCategory),
      ),
    );
  }, [allItems, activeSubCategory]);

  /* Filtered Items based on search, Veg/Non-Veg, Subcat & Leaf category — deduplicated per canonical ID */
  const filteredItems = useMemo(() => {
    let scoped = allItems;

    if (activeSubCategory) {
      scoped = scoped.filter((i) => i.subCategory === activeSubCategory);
    }
    if (activeLeafCategory) {
      scoped = scoped.filter((i) => i.leafCategory === activeLeafCategory);
    }
    if (foodTypeFilter === "VEG") {
      scoped = scoped.filter((i) => isVegItem(i));
    } else if (foodTypeFilter === "NON_VEG") {
      scoped = scoped.filter((i) => !isVegItem(i));
    }
    const needle = normalizeItemSearch(search);
    if (needle) {
      scoped = scoped.filter(
        (i) =>
          normalizeItemSearch(i.name).includes(needle) ||
          (i.aliases ?? []).some(alias => alias.normalizedAlias.includes(needle)) ||
          normalizeItemSearch(i.leafCategory).includes(needle) ||
          normalizeItemSearch(i.subCategory).includes(needle),
      );
    }

    const seen = new Set<string>();
    return scoped.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  }, [
    allItems,
    activeSubCategory,
    activeLeafCategory,
    foodTypeFilter,
    search,
  ]);

  /* Selected items list — strictly one canonical entry per item ID */
  const selectedItems = useMemo(() => {
    const byId = new Map<string, CatalogItem & { quantity: number }>();
    for (const item of allItems) {
      if ((selectedQty[item.id] || 0) <= 0) continue;
      if (!byId.has(item.id)) {
        byId.set(item.id, { ...item, quantity: 1 });
      }
    }
    return Array.from(byId.values());
  }, [allItems, selectedQty]);

  /* Thankam Add / Remove Dish Toggle */
  const onToggleItem = (item: CatalogItem) => {
    setSelectedQty((prev) => {
      const next = { ...prev };
      if (next[item.id]) {
        delete next[item.id];
      } else {
        next[item.id] = 1;
      }
      return next;
    });
  };

  const onRemoveItem = (itemId: string) => {
    setSelectedQty((prev) => {
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  };

  const openMenuReview = () => {
    if (document.activeElement instanceof HTMLElement) {
      cartOpenerRef.current = document.activeElement;
    }
    setShowCheckout(false);
    setShowCartModal(true);
  };

  const closeMenuReview = () => {
    setShowCartModal(false);
    setShowCheckout(false);
    setIsCalendarOpen(false);
    requestAnimationFrame(() => cartOpenerRef.current?.focus({ preventScroll: true }));
  };

  const signInForCheckout = () => {
    setAuthRedirectTarget("cart");
    setShowCartModal(false);
    setAuthModalOpen(true);
  };

  const continueToEventDetails = () => {
    if (selectedItems.length === 0) return;
    if (!isAuthenticated) {
      signInForCheckout();
      return;
    }
    setForm((prev) => ({
      ...prev,
      customerName: prev.customerName || profile.name,
      customerPhone: prev.customerPhone || authenticatedPhone,
    }));
    setShowCheckout(true);
  };

  /* Validation errors */
  const fieldErrors = useMemo(() => {
    if (!submitAttempted) return {} as Record<string, string>;
    const errs: Record<string, string> = {};
    if (!sanitizeNameInput(form.customerName).trim()) errs.customerName = "Full name is required";
    const phone = sanitizePhoneInput(authenticatedPhone || form.customerPhone);
    if (!/^\d{10}$/.test(phone)) errs.customerPhone = "Enter a valid 10-digit number";
    if (!form.eventDate) {
      errs.eventDate = "Event date is required";
    } else {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const parsed = parseDateInput(form.eventDate);
      if (parsed && parsed < today) {
        errs.eventDate = "Event date cannot be in the past";
      }
    }
    if (!form.eventType) errs.eventType = "Please select an event type";
    if (!form.venue) errs.venue = "Please select a venue";
    const gc = Number.parseInt(form.guestCount, 10);
    if (!Number.isInteger(gc) || gc < 1) errs.guestCount = "Enter a valid guest count";
    return errs;
  }, [submitAttempted, form, authenticatedPhone]);

  /* ── Submit Quotation Request ── */
  const onSubmit = async () => {
    setSubmitAttempted(true);

    if (!accessToken) {
      signInForCheckout();
      return;
    }

    const customerName = sanitizeNameInput(form.customerName).trim();
    const submitPhone = sanitizePhoneInput(form.customerPhone || authenticatedPhone);
    let customerAddress = hasAddress ? form.customerAddress.trim() : "";
    if (locationPin && !customerAddress.includes(locationPin.mapUrl)) {
      customerAddress = customerAddress
        ? `${customerAddress}\n📍 Pinned Location: ${locationPin.mapUrl}`
        : `📍 Pinned Location: ${locationPin.mapUrl}`;
    }

    let finalNotes = form.notes.trim();

    // Attach Customer Email from Form, Login, or Saved Profile if provided
    const profileEmail = (form.customerEmail || authEmail || profile.email).trim();
    if (profileEmail && !finalNotes.includes(profileEmail)) {
      finalNotes = finalNotes ? `${finalNotes}\n[Email: ${profileEmail}]` : `[Email: ${profileEmail}]`;
    }

    if (hasAlternateContact && (form.alternateName?.trim() || form.alternatePhone?.trim())) {
      const altParts: string[] = [];
      if (form.alternateName?.trim()) altParts.push(`Alternate Contact: ${form.alternateName.trim()}`);
      if (form.alternatePhone?.trim()) altParts.push(`Alt Phone: ${sanitizePhoneInput(form.alternatePhone)}`);
      const altSummary = altParts.join(" • ");
      finalNotes = finalNotes ? `${finalNotes}\n[${altSummary}]` : `[${altSummary}]`;
      if (customerAddress) {
        customerAddress = `${customerAddress} | ${altSummary}`;
      } else {
        customerAddress = altSummary;
      }
    }

    const guestCount = Number.parseInt(form.guestCount, 10);

    if (!customerName || !submitPhone || !form.eventDate || !form.eventType || !form.venue) {
      toast.error("Please fill all required customer and event fields");
      return;
    }
    if (selectedItems.length === 0) {
      toast.error("Please select at least one dish for your menu");
      return;
    }

    // Pass unitPrice: 0 so admin determines the official pricing upon quoting
    const payload: QuotationPayload = {
      customerName,
      customerPhone: submitPhone,
      customerEmail: profileEmail || undefined,
      customerAddress: customerAddress || undefined,
      eventDate: form.eventDate,
      eventType: form.eventType.trim(),
      venue: customVenueName.trim()
        ? `${form.venue.trim()} — ${customVenueName.trim()}`
        : form.venue.trim(),
      guestCount,
      notes: finalNotes || undefined,
      gstPercent: DEFAULT_GST,
      items: selectedItems.map((item) => {
        const rawU = (item.unit || '').toLowerCase().trim();
        let foodUnit = 'Guests';
        if (rawU === 'glass' || rawU === 'glasses') foodUnit = 'Glass';
        else if (rawU === 'cup' || rawU === 'cups') foodUnit = 'Cup';

        return {
          itemId: item.id,
          name: item.name,
          quantity: guestCount,
          unit: foodUnit,
          unitPrice: 0,
        };
      }),
    };

    try {
      setSubmitting(true);
      try {
        updateProfile({
          name: customerName,
          phone: submitPhone,
          ...(profileEmail ? { email: profileEmail } : {}),
        });
      } catch {
        /* empty */
      }
      if (editingQuotationId) {
        const response = await customerPortalService.updateMyQuotation(
          accessToken,
          editingQuotationId,
          payload,
        );
        toast.success(`Request updated: ${response.quotationNumber}`);
        setEditingQuotationId(null);
        navigate("/customer/track");
      } else {
        const response = await customerPortalService.submitQuotationRequest(accessToken, payload);
        toast.success(`Quotation request submitted: ${response.quotationNumber}`);
      }
      setSelectedQty({});
      if (typeof window !== "undefined") {
        localStorage.removeItem(CUSTOMER_PORTAL_CART_KEY);
      }
      setShowCartModal(false);
      setShowCheckout(false);
      setSubmitAttempted(false);
      navigate("/customer/track");
    } catch (error: any) {
      toast.error(error?.response?.data?.message ?? "Failed to submit request");
    } finally {
      setSubmitting(false);
    }
  };

  /* OTP Resend Wall-Clock Timer & App Visibility Sync */
  useEffect(() => {
    const syncTimer = () => {
      const remaining = getRemainingResendCooldown();
      setResendCooldown(remaining);
      if (remaining <= 0) {
        try {
          sessionStorage.removeItem(OTP_RESEND_TARGET_KEY);
        } catch {
          /* ignore */
        }
      }
      return remaining;
    };

    syncTimer();

    const interval = setInterval(() => {
      syncTimer();
    }, 1000);

    const onVisibilityOrFocus = () => {
      syncTimer();
    };

    document.addEventListener("visibilitychange", onVisibilityOrFocus);
    window.addEventListener("focus", onVisibilityOrFocus);
    window.addEventListener("pageshow", onVisibilityOrFocus);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
      window.removeEventListener("focus", onVisibilityOrFocus);
      window.removeEventListener("pageshow", onVisibilityOrFocus);
    };
  }, [authOtpRequested]);

  const resetAuthOtpSession = () => {
    setAuthOtpRequested(false);
    setAuthOtp("");
    setResendCooldown(0);
    try {
      sessionStorage.removeItem(OTP_RESEND_TARGET_KEY);
      sessionStorage.removeItem(OTP_SESSION_KEY);
    } catch {
      /* ignore */
    }
  };

  /* OTP Handlers */
  const onRequestAuthOtp = async () => {
    const sanitizedPhone = sanitizePhoneInput(authPhone);
    if (!sanitizedPhone || !/^\d{10}$/.test(sanitizedPhone)) {
      toast.error("Enter a valid 10-digit phone number");
      return;
    }
    try {
      setAdminPhoneAlert(false);
      setAuthLoading(true);
      const res = await customerPortalService.requestOtp(sanitizedPhone, '11');
      const targetTime = Date.now() + 30 * 1000;
      try {
        sessionStorage.setItem(OTP_RESEND_TARGET_KEY, String(targetTime));
        sessionStorage.setItem(
          OTP_SESSION_KEY,
          JSON.stringify({
            phone: sanitizedPhone,
            existingCustomer: res.existingCustomer,
            returnToCheckout: authRedirectTarget === "cart",
          }),
        );
      } catch {
        /* ignore */
      }
      setAuthOtpRequested(true);
      setAuthExistingCustomer(res.existingCustomer);
      setAuthPhone(sanitizedPhone);
      setAuthOtp("");
      setResendCooldown(30);
      setTimeout(() => otpInputRefs.current[0]?.focus(), 100);
      if (res.otp) toast.success(`Dev OTP: ${res.otp}`);
      else toast.success("Verification code sent to your mobile number");
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || "Failed to send OTP";
      if (/Admin\/Staff/i.test(msg) || /admin/i.test(msg)) {
        setAdminPhoneAlert(true);
      }
      toast.error(msg);
    } finally {
      setAuthLoading(false);
    }
  };

  const onResendOtp = async () => {
    const sanitizedPhone = sanitizePhoneInput(authPhone);
    if (!sanitizedPhone) return;
    try {
      setAuthLoading(true);
      await customerPortalService.retryOtp(sanitizedPhone, '11');
      const targetTime = Date.now() + 30 * 1000;
      try {
        sessionStorage.setItem(OTP_RESEND_TARGET_KEY, String(targetTime));
      } catch {
        /* ignore */
      }
      setResendCooldown(30);
      toast.success("Verification code resent");
    } catch (err: any) {
      toast.error(err?.response?.data?.message ?? 'Failed to resend OTP');
    } finally {
      setAuthLoading(false);
    }
  };

  const onVerifyAuthOtp = async () => {
    const sanitizedOtp = authOtp.replace(/\D/g, "").slice(0, CUSTOMER_PORTAL_OTP_LENGTH);
    const sanitizedPhone = sanitizePhoneInput(authPhone);
    const sanitizedName = sanitizeNameInput(authName).trim();

    if (!sanitizedOtp || sanitizedOtp.length < CUSTOMER_PORTAL_OTP_LENGTH) {
      toast.error(`Enter the 4-digit OTP`);
      return;
    }
    if (!authExistingCustomer && !sanitizedName) {
      toast.error("Please enter your full name to proceed");
      return;
    }
    try {
      setAuthLoading(true);
      const res = await customerPortalService.verifyOtp(
        sanitizedPhone,
        sanitizedOtp,
        authExistingCustomer ? undefined : sanitizedName,
        authExistingCustomer ? undefined : authEmail,
      );
      const stored = {
        name: res.customerName ?? sanitizedName,
        email: res.customerEmail ?? authEmail,
        phone: sanitizedPhone,
      };
      signIn(res.accessToken, stored);
      setForm((prev) => ({
        ...prev,
        customerName: prev.customerName || stored.name,
        customerPhone: stored.phone,
      }));
      try {
        sessionStorage.removeItem(OTP_RESEND_TARGET_KEY);
        sessionStorage.removeItem(OTP_SESSION_KEY);
      } catch {
        /* ignore */
      }
      setResendCooldown(0);
      setAuthOtpRequested(false);
      toast.success("Login successful");
      setAuthModalOpen(false);
      if (authRedirectTarget === "cart") {
        setShowCheckout(true);
        setShowCartModal(true);
        return;
      }
      navigate(authRedirectTarget === "agreement" ? "/customer/agreement" : "/customer/track", { replace: signInPage });
    } catch (err: any) {
      toast.error(err?.response?.data?.message ?? "Invalid OTP");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleOtpDigit = (index: number, val: string) => {
    const digits = val.replace(/\D/g, "");
    if (digits.length > 1) {
      const arr = authOtp.padEnd(CUSTOMER_PORTAL_OTP_LENGTH, " ").split("");
      for (let i = 0; i < digits.length && index + i < CUSTOMER_PORTAL_OTP_LENGTH; i++) {
        arr[index + i] = digits[i];
      }
      setAuthOtp(arr.join("").trimEnd());
      const nextIdx = Math.min(index + digits.length, CUSTOMER_PORTAL_OTP_LENGTH - 1);
      otpInputRefs.current[nextIdx]?.focus();
      return;
    }
    const arr = authOtp.padEnd(CUSTOMER_PORTAL_OTP_LENGTH, " ").split("");
    arr[index] = digits;
    setAuthOtp(arr.join("").trimEnd());
    if (digits && index < CUSTOMER_PORTAL_OTP_LENGTH - 1) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && (!authOtp[index] || authOtp[index] === " ") && index > 0) {
      otpInputRefs.current[index - 1]?.focus();
    }
  };

  const authForm = (
    <div className="space-y-4">
      {!authOtpRequested ? (
        /* STEP 1: PHONE NUMBER ENTRY */
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void onRequestAuthOtp();
          }}
        >
          <div>
            <label htmlFor="customer-mobile" className="mb-1.5 block text-sm font-bold text-[color:var(--customer-ink)]">
              Mobile Number <span className="text-rose-500">*</span>
            </label>
            <div className="flex overflow-hidden rounded-2xl border border-neutral-200 bg-neutral-50 transition focus-within:border-[#D4AF37] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#D4AF37]/20">
              <div className="flex items-center gap-1.5 border-r border-neutral-200 bg-neutral-100/90 px-3.5 text-xs font-bold text-neutral-700 select-none">
                <span>+91</span>
              </div>
              <input
                type="tel"
                id="customer-mobile"
                inputMode="numeric"
                autoComplete="tel-national"
                value={authPhone}
                onChange={(e) => {
                  setAuthPhone(sanitizePhoneInput(e.target.value));
                  if (adminPhoneAlert) setAdminPhoneAlert(false);
                }}
                placeholder="Enter 10-digit number"
                maxLength={10}
                className="flex-1 bg-transparent px-3.5 py-3 text-sm font-semibold tracking-wider text-neutral-900 placeholder:text-neutral-400 outline-none"
              />
              {authPhone.length > 0 && (
                <button
                  type="button"
                  aria-label="Clear mobile number"
                  onClick={() => {
                    setAuthPhone("");
                    setAdminPhoneAlert(false);
                  }}
                  className="px-3 text-neutral-400 hover:text-neutral-600"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          {adminPhoneAlert && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50/90 p-3.5 text-xs text-amber-950 shadow-sm animate-in fade-in duration-200">
              <div className="flex items-start gap-2.5">
                <ShieldAlert size={17} className="text-amber-700 shrink-0 mt-0.5" />
                <div className="space-y-1.5 flex-1">
                  <p className="font-bold text-amber-950">Staff / Admin Account Detected</p>
                  <p className="text-[11px] text-amber-800 leading-relaxed">
                    This phone number is registered to Thankam Events administration. To manage events, log in through the management dashboard. For customer bookings, please use a customer mobile number.
                  </p>
                  <a
                    href="/admin"
                    className="inline-flex items-center gap-1 font-bold text-[#B8860B] hover:text-[#9A7009] hover:underline text-[11px] pt-1"
                  >
                    Go to Admin Portal →
                  </a>
                </div>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={authLoading || authPhone.length !== 10}
            className="customer-button customer-button-primary min-h-11 w-full"
          >
            {authLoading ? (
              <>
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                <span>Sending Code...</span>
              </>
            ) : (
              <>
                <ShieldCheck size={15} />
                <span>Get Verification Code</span>
                <ArrowRight size={14} />
              </>
            )}
          </button>
        </form>
      ) : (
        /* STEP 2: OTP VERIFICATION & PROFILE DETAILS */
        <div className="space-y-4">
          {/* Target Phone Pill with Change Option */}
          <div className="flex items-center justify-between rounded-xl bg-neutral-50 border border-neutral-200 px-3.5 py-2.5">
            <div className="flex items-center gap-2.5">
              <div className="grid h-8 w-8 place-items-center rounded-xl bg-amber-100 text-[#B8860B]">
                <Smartphone size={16} />
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 leading-none">
                  Verification Code Sent To
                </p>
                <p className="text-xs font-black text-neutral-800 mt-1 leading-none">
                  +91 {authPhone}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={resetAuthOtpSession}
              className="text-xs font-bold text-[#B8860B] hover:text-[#9A7009] hover:underline cursor-pointer"
            >
              Change
            </button>
          </div>

          {/* OTP Digits Grid */}
          <div>
            <label className="mb-2 block text-center text-xs font-bold uppercase tracking-widest text-neutral-500">
              Enter 4-Digit Verification Code
            </label>
            <div className="flex justify-center gap-2.5">
              {Array.from({ length: CUSTOMER_PORTAL_OTP_LENGTH }).map((_, i) => {
                const hasVal = Boolean(authOtp[i] && authOtp[i] !== " ");
                return (
                  <input
                    key={i}
                    ref={(el) => {
                      otpInputRefs.current[i] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    aria-label={"Verification digit " + (i + 1)}
                    autoComplete={i === 0 ? "one-time-code" : "off"}
                    maxLength={1}
                    value={hasVal ? authOtp[i] : ""}
                    onChange={(e) => handleOtpDigit(i, e.target.value)}
                    onKeyDown={(e) => handleOtpKeyDown(i, e)}
                    className={cn(
                      "h-12 w-11 sm:h-13 sm:w-12 rounded-xl border-2 text-center text-xl font-black transition-all outline-none",
                      hasVal
                        ? "border-[#D4AF37] bg-amber-50/20 text-neutral-900 ring-2 ring-[#D4AF37]/20"
                        : "border-neutral-200 bg-neutral-50 text-neutral-900 focus:border-[#D4AF37] focus:bg-white focus:ring-2 focus:ring-[#D4AF37]/20",
                    )}
                  />
                );
              })}
            </div>

            {/* Resend Verification Code */}
            <div className="mt-3 flex items-center justify-between rounded-xl bg-neutral-50 border border-neutral-200/70 px-3.5 py-2.5 text-xs">
              <span className="text-[11px] text-neutral-500 font-medium">Didn&apos;t receive the code?</span>
              {resendCooldown > 0 ? (
                <span className="text-[11px] font-semibold text-neutral-400">
                  Resend in <span className="tabular-nums text-neutral-700 font-bold">{resendCooldown}s</span>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => void onResendOtp()}
                  disabled={authLoading}
                  className="text-[11px] font-bold text-[#B8860B] hover:text-[#9A7009] hover:underline cursor-pointer"
                >
                  Resend Code
                </button>
              )}
            </div>
          </div>

          {/* New Customer Registration Profile Inputs */}
          {!authExistingCustomer && (
            <div className="space-y-3 pt-3 border-t border-neutral-100">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-600">
                  Customer Profile
                </span>
                <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200/60 rounded-full px-2 py-0.5">
                  New Customer
                </span>
              </div>

              {/* Name field (REQUIRED) */}
              <div className="space-y-1">
                <label className="flex items-center justify-between text-xs font-bold text-neutral-700">
                  <span>
                    Full Name <span className="text-rose-500">*</span>
                  </span>
                  {authOtp.replace(/\D/g, "").length === CUSTOMER_PORTAL_OTP_LENGTH && !authName.trim() && (
                    <span className="text-[10px] text-rose-500 font-bold animate-pulse">
                      Name is required
                    </span>
                  )}
                </label>
                <div
                  className={cn(
                    "flex items-center rounded-xl border bg-neutral-50 transition focus-within:bg-white",
                    authOtp.replace(/\D/g, "").length === CUSTOMER_PORTAL_OTP_LENGTH && !authName.trim()
                      ? "border-rose-300 focus-within:border-rose-500 focus-within:ring-2 focus-within:ring-rose-200"
                      : "border-neutral-200 focus-within:border-[#D4AF37] focus-within:ring-2 focus-within:ring-[#D4AF37]/20",
                  )}
                >
                  <div className="pointer-events-none pl-3 text-neutral-400">
                    <User size={15} />
                  </div>
                  <input
                    type="text"
                    value={authName}
                    onChange={(e) => setAuthName(sanitizeNameInput(e.target.value))}
                    placeholder="Enter your full name"
                    className="h-10 w-full bg-transparent pl-2.5 pr-3 text-xs font-semibold text-neutral-800 placeholder:text-neutral-400 outline-none"
                  />
                </div>
              </div>

              {/* Email field (OPTIONAL) */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-neutral-700">Email Address</label>
                  <span className="text-[10px] text-neutral-400 font-medium">Optional</span>
                </div>
                <div className="flex items-center rounded-xl border border-neutral-200 bg-neutral-50 transition focus-within:border-[#D4AF37] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#D4AF37]/20">
                  <div className="pointer-events-none pl-3 text-neutral-400">
                    <Mail size={15} />
                  </div>
                  <input
                    type="email"
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="Enter email for digital invoices"
                    className="h-10 w-full bg-transparent pl-2.5 pr-3 text-xs font-semibold text-neutral-800 placeholder:text-neutral-400 outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Submit Button */}
          {(() => {
            const isOtpComplete = authOtp.replace(/\D/g, "").length === CUSTOMER_PORTAL_OTP_LENGTH;
            const isNameEntered = Boolean(authName.trim() && authName.trim().length >= 2);
            const canSubmit = !authLoading && isOtpComplete && (authExistingCustomer || isNameEntered);

            return (
              <button
                type="button"
                onClick={() => void onVerifyAuthOtp()}
                disabled={!canSubmit}
                className="customer-button customer-button-primary min-h-11 w-full"
              >
                {authLoading ? (
                  <>
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                    <span>Verifying & Signing In...</span>
                  </>
                ) : !isOtpComplete ? (
                  <span>Enter 4-Digit OTP</span>
                ) : !authExistingCustomer && !isNameEntered ? (
                  <span>Enter Full Name to Continue</span>
                ) : (
                  <>
                    <CheckCircle2 size={14} aria-hidden="true" />
                    <span>Verify & Sign In</span>
                  </>
                )}
              </button>
            );
          })()}
        </div>
      )}
    </div>
  );
  const authTitle = authOtpRequested ? "Verify your number" : "Sign in to your portal";
  const authDescription = authOtpRequested
    ? "Enter the four-digit code sent to +91 " + authPhone + "."
    : authRedirectTarget === "cart"
      ? "Verify your mobile number to continue your quote request."
      : "Use your mobile number to view quotations and manage your event agreements.";

  if (signInPage) {
    if (isAuthenticated) {
      return <Navigate replace to={authRedirectTarget === "agreement" ? "/customer/agreement" : "/customer/track"} />;
    }
    return (
      <div className="customer-page">
        <CustomerHeader companyName={companyName} logoUrl={companyLogo} />
        <main className="customer-container customer-main">
          <div className="customer-login">
            <div className="customer-login-media">
              <img src="/assets/img/event-marriage.jpg" alt="" />
              <p className="customer-login-note">Your event details, all in one place.</p>
            </div>
            <section className="customer-login-panel" aria-labelledby="customer-sign-in-title">
              <Link to="/customer/portal" className="mb-5 inline-flex items-center gap-2 text-sm font-bold text-[color:var(--customer-black)] hover:underline">
                <ArrowLeft size={15} aria-hidden="true" /> Back to the menu
              </Link>
              <h1 id="customer-sign-in-title">{authTitle}</h1>
              <p className="customer-login-description">{authDescription}</p>
              <div className="customer-login-form">{authForm}</div>
            </section>
          </div>
        </main>
        <CustomerFooter companyName={companyName} />
      </div>
    );
  }

  const dishCount = selectedItems.length;

  return (
    <div className="customer-page">
      <CustomerHeader companyName={companyName} logoUrl={companyLogo} showSignIn>
        <button
          type="button"
          className="customer-icon-button"
          onClick={() => {
            if (dishCount > 0) openMenuReview();
            else document.getElementById("customer-menu")?.scrollIntoView();
          }}
          aria-label={"Your menu, " + dishCount + " selected"}
        >
          <ShoppingBag size={17} aria-hidden="true" />
          {dishCount > 0 && (
            <span className="absolute -right-1 -top-1 grid min-h-4 min-w-4 place-items-center rounded-full bg-[color:var(--customer-black)] px-1 text-[9px] font-bold text-white">
              {dishCount}
            </span>
          )}
        </button>
      </CustomerHeader>

      <main className="customer-container customer-main">
        <div className="customer-menu-layout">
          <CustomerMenu
            dishes={filteredItems}
            selectedQty={selectedQty}
            loading={loading}
            menuTypes={subCategories}
            activeMenu={activeSubCategory}
            onMenuChange={(category) => {
              setActiveSubCategory(category);
              setActiveLeafCategory("");
            }}
            courses={leafSubCategories}
            activeCourse={activeLeafCategory}
            onCourseChange={setActiveLeafCategory}
            diet={foodTypeFilter}
            onDietChange={setFoodTypeFilter}
            search={search}
            onSearchChange={setSearch}
            onToggleDish={onToggleItem}
            describeDish={getItemDescription}
            isVegetarian={isVegItem}
          />
          <CustomerMenuSummary
            dishes={selectedItems}
            onRemove={onRemoveItem}
            onClear={() => setSelectedQty({})}
            onReview={openMenuReview}
            showMobile={!showCartModal && !authModalOpen}
          />
        </div>
      </main>
      <CustomerFooter companyName={companyName} />

      {/* ── Thankam CART & CHECKOUT SLIDE-UP MODAL ── */}
      {showCartModal && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-black/65 backdrop-blur-md md:items-center md:p-4 animate-fade-in"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeMenuReview();
          }}
        >
          <div
            ref={cartDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="customer-cart-dialog-title"
            tabIndex={-1}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !isCalendarOpen) closeMenuReview();
            }}
            className="flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border border-[color:var(--customer-line)] bg-[color:var(--customer-surface)] outline-none shadow-2xl md:rounded-3xl"
          >
            {/* Modal Header */}
            <div className="relative flex shrink-0 items-center justify-between bg-[color:var(--customer-black)] px-5 py-4">
              <div className="flex items-center gap-3">
                {showCheckout && (
                  <button
                    type="button"
                    onClick={() => setShowCheckout(false)}
                    aria-label="Back to menu review"
                    className="grid h-8 w-8 place-items-center rounded-xl bg-white/10 text-white hover:bg-white/20 transition"
                  >
                    <ArrowLeft size={16} />
                  </button>
                )}
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#F3CA52]">
                    {showCheckout ? "Step 2 of 2" : "Step 1 of 2"}
                  </p>
                  <h2 id="customer-cart-dialog-title" className="text-lg sm:text-xl font-bold text-white">
                    {showCheckout ? "Event details" : "Review your menu"}
                  </h2>
                </div>
              </div>

              <button
                type="button"
                onClick={closeMenuReview}
                aria-label={showCheckout ? "Close event details" : "Close menu review"}
                className="grid h-8 w-8 place-items-center rounded-xl bg-white/10 text-white/80 hover:bg-rose-500/20 hover:text-white transition"
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="flex-1 space-y-4 overflow-y-auto bg-[color:var(--customer-paper)] p-5">
              {!showCheckout ? (
                /* ── STEP 1: REVIEW MENU (NO PRICES) ── */
                <>
                  {dishCount > 0 ? (
                    <ul aria-label="Selected dishes" className="divide-y divide-[color:var(--customer-line)] rounded-xl border border-[color:var(--customer-line)] bg-[color:var(--customer-surface)]">
                      {selectedItems.map((item) => (
                        <li key={item.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <VegNonVegIcon isVeg={isVegItem(item)} size={13} />
                            <div>
                              <p className="text-sm font-bold">{item.name}</p>
                              <p className="text-xs text-neutral-600">{item.leafCategory}</p>
                            </div>
                          </div>
                          <button
                            type="button"
                            className="customer-icon-button shrink-0 hover:text-rose-700"
                            aria-label={`Remove ${item.name}`}
                            onClick={() => onRemoveItem(item.id)}
                          >
                            <Trash2 size={15} aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="rounded-xl border border-[color:var(--customer-line)] bg-[color:var(--customer-surface)] px-4 py-6 text-center text-sm font-semibold">
                      Your menu is empty.
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={closeMenuReview}
                    className="customer-button customer-button-secondary w-full"
                  >
                    Back to dishes
                  </button>
                </>
              ) : (
                /* ── STEP 2: EVENT & DELIVERY DETAILS ── */
                <>
                  {/* Customer Details */}
                  <div className="rounded-2xl border border-neutral-200 bg-white p-4 space-y-3.5 shadow-2xs">
                    <div className="flex items-center justify-between border-b border-neutral-100 pb-2">
                      <div className="flex items-center gap-2">
                        <UserRound size={14} className="text-[#B8860B]" />
                        <h4 className="text-xs font-black uppercase tracking-wider text-neutral-800">
                          Your Contact Information
                        </h4>
                      </div>
                      {authenticatedPhone && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200">
                          <CheckCircle2 size={11} className="text-amber-600" />
                          Verified
                        </span>
                      )}
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="text-[11px] font-bold text-neutral-700">Full Name *</label>
                        <Input
                          value={form.customerName}
                          onChange={(e) =>
                            setForm((s) => ({ ...s, customerName: sanitizeNameInput(e.target.value) }))
                          }
                          placeholder="Your full name"
                          className={`h-10 text-xs rounded-xl mt-1 ${fieldErrors.customerName ? "border-rose-400 ring-1 ring-rose-400" : ""}`}
                        />
                        {fieldErrors.customerName && (
                          <p className="text-[10px] text-rose-500 font-bold mt-1">{fieldErrors.customerName}</p>
                        )}
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-neutral-700">Phone Number *</label>
                        <Input
                          value={form.customerPhone || authenticatedPhone}
                          onChange={(e) =>
                            setForm((s) => ({ ...s, customerPhone: sanitizePhoneInput(e.target.value) }))
                          }
                          placeholder="10-digit number"
                          className={`h-10 text-xs rounded-xl mt-1 ${fieldErrors.customerPhone ? "border-rose-400 ring-1 ring-rose-400" : ""}`}
                        />
                        {fieldErrors.customerPhone && (
                          <p className="text-[10px] text-rose-500 font-bold mt-1">{fieldErrors.customerPhone}</p>
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] font-bold text-neutral-700">Email Address (for Quotation PDF)</label>
                        <span className="text-[10px] font-semibold text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">Recommended</span>
                      </div>
                      <Input
                        type="email"
                        value={form.customerEmail || ""}
                        onChange={(e) =>
                          setForm((s) => ({ ...s, customerEmail: e.target.value }))
                        }
                        placeholder="e.g. name@example.com (receives proposal & updates)"
                        className="h-10 text-xs rounded-xl mt-1"
                      />
                    </div>

                    {/* Checkboxes: Alternate Contact & Address */}
                    <div className="pt-2 border-t border-neutral-100 space-y-2.5">
                      {/* Checkbox 1: Alternate Contact Person or Number */}
                      <label className="flex items-center gap-2 cursor-pointer select-none text-xs font-bold text-neutral-700 hover:text-neutral-900">
                        <input
                          type="checkbox"
                          checked={hasAlternateContact}
                          onChange={(e) => setHasAlternateContact(e.target.checked)}
                          className="h-4 w-4 rounded border-neutral-300 text-[#B8860B] focus:ring-[#D4AF37]"
                        />
                        <span>Add alternate contact person or phone number</span>
                      </label>

                      {hasAlternateContact && (
                        <div className="grid gap-3 sm:grid-cols-2 rounded-xl bg-neutral-50/80 p-3 border border-neutral-200/80 animate-in fade-in slide-in-from-top-1">
                          <div>
                            <label className="text-[10px] font-bold text-neutral-600">
                              Alternate Contact Person Name
                            </label>
                            <Input
                              value={form.alternateName || ""}
                              onChange={(e) =>
                                setForm((s) => ({ ...s, alternateName: sanitizeNameInput(e.target.value) }))
                              }
                              placeholder="e.g. Event Coordinator, Spouse, Sibling"
                              className="h-9 text-xs rounded-lg mt-1 bg-white"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-bold text-neutral-600">
                              Alternate Phone Number
                            </label>
                            <Input
                              value={form.alternatePhone || ""}
                              onChange={(e) =>
                                setForm((s) => ({ ...s, alternatePhone: sanitizePhoneInput(e.target.value) }))
                              }
                              placeholder="10-digit number"
                              className="h-9 text-xs rounded-lg mt-1 bg-white"
                            />
                          </div>
                        </div>
                      )}

                      {/* Checkbox 2: Full Postal / Venue Delivery Address */}
                      <label className="flex items-center gap-2 cursor-pointer select-none text-xs font-bold text-neutral-700 hover:text-neutral-900">
                        <input
                          type="checkbox"
                          checked={hasAddress}
                          onChange={(e) => setHasAddress(e.target.checked)}
                          className="h-4 w-4 rounded border-neutral-300 text-[#B8860B] focus:ring-[#D4AF37]"
                        />
                        <span>Add postal / billing address (Optional)</span>
                      </label>

                      {hasAddress && (
                        <div className="rounded-xl bg-neutral-50/80 p-3 border border-neutral-200/80 animate-in fade-in slide-in-from-top-1">
                          <label className="text-[10px] font-bold text-neutral-600">
                            Full Postal / Venue Address
                          </label>
                          <Textarea
                            value={form.customerAddress}
                            onChange={(e) =>
                              setForm((s) => ({ ...s, customerAddress: e.target.value }))
                            }
                            placeholder="House / Hall Name, Street, Landmark, City, Pincode..."
                            className="text-xs rounded-lg mt-1 bg-white"
                            rows={2}
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Event Details */}
                  <div className="rounded-2xl border border-neutral-200 bg-white p-4 space-y-3">
                    <div className="flex items-center gap-2 border-b border-neutral-100 pb-2">
                      <CalendarDays size={14} className="text-[#B8860B]" />
                      <h4 className="text-xs font-black uppercase tracking-wider text-neutral-800">
                        Event Schedule &amp; Venue
                      </h4>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      {/* Event Date */}
                      <div ref={datePickerContainerRef}>
                        <label className="text-[11px] font-bold text-neutral-700">Event Date *</label>
                        <LocalizationProvider dateAdapter={AdapterDateFns}>
                          <DatePicker
                            open={isCalendarOpen}
                            onOpen={() => setIsCalendarOpen(true)}
                            onClose={() => setIsCalendarOpen(false)}
                            closeOnSelect={true}
                            value={parseDateInput(form.eventDate)}
                            onChange={(value) => {
                              setForm((s) => ({ ...s, eventDate: formatDateInput(value) }));
                              setIsCalendarOpen(false);
                            }}
                            disablePast
                            minDate={new Date(new Date().setHours(0, 0, 0, 0))}
                            format="dd/MM/yyyy"
                            slotProps={{
                              popper: { sx: { zIndex: 99999 } },
                              day: { className: "customer-calendar-choice" },
                              yearButton: { className: "customer-calendar-choice" },
                              textField: {
                                onClick: () => setIsCalendarOpen((prev) => !prev),
                                fullWidth: true,
                                size: "small",
                                sx: {
                                  mt: 0.5,
                                  "& .MuiOutlinedInput-root": {
                                    borderRadius: "0.75rem",
                                    height: "40px",
                                    backgroundColor: "#fff",
                                  },
                                },
                              },
                            }}
                          />
                        </LocalizationProvider>
                      </div>

                      {/* Guest Count */}
                      <div>
                        <label className="text-[11px] font-bold text-neutral-700">Guest Count (Number of Guests) *</label>
                        <Input
                          type="number"
                          min={1}
                          value={form.guestCount}
                          onChange={(e) => setForm((s) => ({ ...s, guestCount: e.target.value }))}
                          placeholder="e.g. 250"
                          className="h-10 text-xs rounded-xl mt-1"
                        />
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2 mt-2">
                      {/* Event Type */}
                      <div>
                        <label className="text-[11px] font-bold text-neutral-700">Event Type *</label>
                        <div className="mt-1">
                          <LuxurySelect
                            value={form.eventType}
                            onChange={(val) => setForm((s) => ({ ...s, eventType: val }))}
                            options={EVENT_TYPE_OPTIONS}
                            placeholder="Select celebration type"
                          />
                        </div>
                      </div>

                      {/* Venue Type */}
                      <div>
                        <label className="text-[11px] font-bold text-neutral-700">Venue *</label>
                        <div className="mt-1">
                          <LuxurySelect
                            value={form.venue}
                            onChange={(val) => setForm((s) => ({ ...s, venue: val }))}
                            options={VENUE_OPTIONS}
                            placeholder="Select venue"
                          />
                        </div>
                      </div>

                      {/* Optional Specific Convention Center / Auditorium Name */}
                      <div>
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-bold text-neutral-700 flex items-center gap-1.5">
                            <Building2 size={13} className="text-[#B8860B]" />
                            <span>Convention Center / Auditorium / Hall Name</span>
                          </label>
                          <span className="text-[10px] font-bold text-neutral-400 bg-neutral-100 px-2 py-0.5 rounded-full">
                            Optional
                          </span>
                        </div>
                        <Input
                          value={customVenueName}
                          onChange={(e) => setCustomVenueName(e.target.value)}
                          placeholder="e.g. Al-Saj Convention Centre / Sree Krishna Auditorium"
                          className="h-10 text-xs rounded-xl mt-1.5 font-medium"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Digital Proposal & Invoices Email */}
                  <div className="rounded-2xl border border-neutral-200 bg-white p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-black uppercase tracking-wider text-neutral-800 flex items-center gap-1.5">
                        <Mail size={13} className="text-[#B8860B]" />
                        Email for Digital Proposal &amp; Invoices
                      </label>
                      <span className="text-[10px] text-neutral-400 font-semibold">Recommended</span>
                    </div>
                    <Input
                      type="email"
                      value={authEmail}
                      onChange={(e) => setAuthEmail(e.target.value)}
                      placeholder="e.g. yourname@gmail.com"
                      className="h-10 text-xs rounded-xl mt-1"
                    />
                    <p className="text-[10px] text-neutral-400">
                      We&apos;ll email the official PDF proposal, agreement, and booking confirmations to this address.
                    </p>
                  </div>

                  {/* Cooking & Catering Instructions */}
                  <div className="rounded-2xl border border-neutral-200 bg-white p-4 space-y-2">
                    <label className="text-xs font-black uppercase tracking-wider text-neutral-800 flex items-center gap-1.5">
                      <FileText size={13} className="text-[#B8860B]" />
                      Cooking &amp; Catering Instructions (Optional)
                    </label>
                    <Textarea
                      value={form.notes}
                      onChange={(e) => setForm((s) => ({ ...s, notes: e.target.value }))}
                      placeholder="Special requests, banana leaf service preference, welcome drink timing, dietary allergies..."
                      className="text-xs rounded-xl mt-1"
                      rows={2}
                    />
                  </div>

                  {/* Location Pin Drop */}
                  <LocationPinMap value={locationPin} onChange={setLocationPin} />
                </>
              )}
            </div>

            {/* Modal Sticky Bottom Action Footer */}
            <div
              className={cn(
                "flex shrink-0 items-center justify-between gap-3 border-t border-neutral-200 bg-white px-5 pt-3.5 pb-[calc(.875rem+env(safe-area-inset-bottom))]",
                showCheckout && "flex-col items-stretch gap-2.5 sm:flex-row sm:items-center sm:gap-4",
              )}
            >
              <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-semibold text-neutral-600" aria-live="polite">
                <span>{dishCount} {dishCount === 1 ? "dish" : "dishes"} selected</span>
                {showCheckout && form.guestCount && (
                  <span className="inline-flex items-center gap-1.5">
                    <span aria-hidden="true" className="h-1 w-1 rounded-full bg-neutral-400" />
                    {form.guestCount} {Number(form.guestCount) === 1 ? "guest" : "guests"}
                  </span>
                )}
              </p>

              {!showCheckout ? (
                <button
                  type="button"
                  onClick={continueToEventDetails}
                  disabled={dishCount === 0}
                  className="customer-button customer-button-primary"
                >
                  <span>{isAuthenticated ? "Continue to event details" : "Sign in to continue"}</span>
                  <ArrowRight size={14} />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void onSubmit()}
                  disabled={submitting}
                  className="customer-button customer-button-primary min-h-11 shrink-0"
                >
                  {submitting ? (
                    <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
                  ) : (
                    <SendHorizontal size={15} className="shrink-0" aria-hidden="true" />
                  )}
                  <span>{submitting ? "Submitting Request..." : "Confirm & Request Quotation"}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <FormDialog
        title={authTitle}
        description={authDescription}
        open={authModalOpen}
        onOpenChange={(open) => {
          setAuthModalOpen(open);
          if (!open) {
            setAdminPhoneAlert(false);
            if (authRedirectTarget === "cart") {
              setShowCheckout(false);
              setShowCartModal(true);
            }
          }
        }}
        preventOutsideClose={authOtpRequested}
        contentClassName="customer-auth-dialog max-w-md"
        bodyClassName="p-5 sm:p-6"
      >
        {authForm}
      </FormDialog>

    </div>
  );
}

/* ── Helper utilities ── */

function sanitizePhoneInput(val: string) {
  return val.replace(/\D/g, "").slice(0, 10);
}

function sanitizeNameInput(val: string) {
  return val.replace(/[^A-Za-z\s]/g, "").replace(/\s{2,}/g, " ");
}

function parseDateInput(val: string) {
  if (!val) return null;
  const [y, m, d] = val.split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

function formatDateInput(date: Date | null) {
  if (!date) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function readPersistedCart(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(CUSTOMER_PORTAL_CART_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function flattenCatalogItems(nodes: CategoryNode[], path: string[] = []): CatalogItem[] {
  const result: CatalogItem[] = [];
  for (const node of nodes) {
    if (NON_FOOD_CATEGORIES.has(node.name)) continue;
    const nextPath = [...path, node.name];
    for (const item of node.items) {
      const topCategory = nextPath[0] ?? node.name;
      if (NON_FOOD_CATEGORIES.has(topCategory)) continue;
      const subCategory = nextPath.length > 1 ? nextPath[1] : nextPath[nextPath.length - 1];
      result.push({
        id: item.id,
        name: item.name,
        aliases: item.aliases,
        unit: item.unit,
        imageUrl: item.imageUrl,
        topCategory,
        subCategory,
        leafCategory: node.name,
        categoryPath: nextPath.join(" > "),
      });
    }
    result.push(...flattenCatalogItems(node.children, nextPath));
  }
  return result;
}
