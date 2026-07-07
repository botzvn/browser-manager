import ReactSelect, { type Props as ReactSelectProps, type GroupBase, type StylesConfig } from "react-select";

export type SelectOption = {
  value: string;
  label: string;
  color?: string;
};

function getSelectStyles<Option = SelectOption, IsMulti extends boolean = false, Group extends GroupBase<Option> = GroupBase<Option>>(): StylesConfig<Option, IsMulti, Group> {
  return {
    control: (base, state) => ({
      ...base,
      minHeight: "36px",
      borderRadius: "var(--radius)",
      border: "none",
      boxShadow: state.isFocused ? "var(--input-shadow-focus)" : "var(--input-shadow-border)",
      backgroundColor: "var(--card)",
      "&:hover": {
        boxShadow: state.isFocused ? "var(--input-shadow-focus)" : "var(--input-shadow-border)",
      },
      fontSize: "0.875rem",
      cursor: "pointer",
      transition: "box-shadow 0.15s, background-color 0.15s",
    }),
    valueContainer: (base) => ({
      ...base,
      padding: "2px 8px",
      flexWrap: "nowrap",
      overflow: "hidden",
    }),
    input: (base) => ({
      ...base,
      margin: 0,
      padding: 0,
      color: "var(--foreground)",
      fontSize: "0.875rem",
    }),
    singleValue: (base) => ({
      ...base,
      color: "var(--foreground)",
      fontSize: "0.875rem",
    }),
    placeholder: (base) => ({
      ...base,
      color: "var(--muted-foreground)",
      fontSize: "0.875rem",
    }),
    multiValue: (base, state) => {
      const data = state.data as any;
      const optionColor = data?.color;
      return {
        ...base,
        backgroundColor: optionColor ? `color-mix(in srgb, ${optionColor} 8%, var(--background))` : "var(--muted)",
        borderRadius: "calc(var(--radius) - 2px)",
        border: optionColor ? `1px solid color-mix(in srgb, ${optionColor} 20%, transparent)` : "1px solid var(--border)",
        margin: "2px 4px 2px 0",
        display: "flex",
        alignItems: "center",
        transition: "all 0.15s ease",
        flexShrink: 0,
      };
    },
    multiValueLabel: (base, state) => {
      const data = state.data as any;
      const optionColor = data?.color;
      return {
        ...base,
        color: optionColor ? `color-mix(in srgb, ${optionColor} 85%, var(--foreground))` : "var(--foreground)",
        fontSize: "0.75rem",
        padding: "2px 6px",
        paddingRight: "3px",
        fontWeight: "600",
      };
    },
    multiValueRemove: (base, state) => {
      const data = state.data as any;
      const optionColor = data?.color;
      return {
        ...base,
        color: optionColor ? `color-mix(in srgb, ${optionColor} 70%, var(--foreground))` : "var(--muted-foreground)",
        borderRadius: "0 calc(var(--radius) - 2px) calc(var(--radius) - 2px) 0",
        cursor: "pointer",
        padding: "0 4px",
        "&:hover": {
          backgroundColor: optionColor ? `color-mix(in srgb, ${optionColor} 20%, transparent)` : "color-mix(in srgb, var(--destructive) 10%, transparent)",
          color: optionColor ? optionColor : "var(--destructive)",
        },
        transition: "background-color 0.15s, color 0.15s",
      };
    },
    indicatorSeparator: () => ({ display: "none" }),
    dropdownIndicator: (base, state) => ({
      ...base,
      color: state.isFocused ? "var(--foreground)" : "var(--muted-foreground)",
      padding: "0 8px",
      "&:hover": { color: "var(--foreground)" },
      transition: "transform 0.15s",
      transform: state.selectProps.menuIsOpen ? "rotate(180deg)" : "rotate(0deg)",
    }),
    clearIndicator: (base) => ({
      ...base,
      color: "var(--muted-foreground)",
      padding: "0 6px",
      "&:hover": { color: "var(--destructive)" },
    }),
    menu: (base) => ({
      ...base,
      borderRadius: "var(--radius)",
      border: "1px solid var(--border)",
      boxShadow: "var(--dropdown-shadow)",
      backgroundColor: "var(--popover)",
      zIndex: 9999,
      marginTop: "4px",
    }),
    menuList: (base) => ({
      ...base,
      padding: "4px",
      maxHeight: "300px",
      overflowY: "auto",
    }),
    option: (base, state) => ({
      ...base,
      borderRadius: "calc(var(--radius) - 2px)",
      fontSize: "0.875rem",
      padding: "6px 10px",
      cursor: "pointer",
      backgroundColor: state.isSelected ? "color-mix(in srgb, var(--primary) 10%, transparent)" : state.isFocused ? "var(--muted)" : "transparent",
      color: state.isSelected ? "var(--primary)" : "var(--foreground)",
      fontWeight: state.isSelected ? "600" : "normal",
      "&:active": {
        backgroundColor: "var(--muted)",
      },
    }),
    group: (base) => ({
      ...base,
      padding: 0,
    }),
    groupHeading: (base) => ({
      ...base,
      fontSize: "0.7rem",
      fontWeight: 700,
      textTransform: "uppercase",
      letterSpacing: "0.08em",
      color: "var(--muted-foreground)",
      padding: "8px 10px 4px",
      margin: 0,
    }),
    menuPortal: (base) => ({
      ...base,
      zIndex: 9999,
    }),
    noOptionsMessage: (base) => ({
      ...base,
      fontSize: "0.875rem",
      color: "var(--muted-foreground)",
      padding: "12px",
    }),
    loadingMessage: (base) => ({
      ...base,
      fontSize: "0.875rem",
      color: "var(--muted-foreground)",
    }),
  };
}

export function SearchSelect<Option = SelectOption, IsMulti extends boolean = false, Group extends GroupBase<Option> = GroupBase<Option>>({
  placeholder = "Search...",
  noOptionsMessage,
  ...props
}: ReactSelectProps<Option, IsMulti, Group>) {
  return (
    <ReactSelect<Option, IsMulti, Group>
      placeholder={placeholder}
      styles={getSelectStyles<Option, IsMulti, Group>()}
      noOptionsMessage={noOptionsMessage ?? (() => "No results found")}
      menuPosition="fixed"
      menuPortalTarget={document.body}
      {...props}
    />
  );
}
