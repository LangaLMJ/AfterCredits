import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { MailCheck, UserPlus } from "lucide-react";
import AuthLayout from "../components/AuthLayout";
import FormField from "../components/FormField";
import { supabase } from "../lib/supabase";

type Field = "username" | "email" | "password" | "confirmPassword";
type Errors = Partial<Record<Field, string>>;

const EMPTY: Record<Field, string> = { username: "", email: "", password: "", confirmPassword: "" };
const MIN_PASSWORD = 8;

function validate(values: Record<Field, string>): Errors {
  const errors: Errors = {};
  if (values.username.trim().length < 3) errors.username = "Username must be at least 3 characters.";
  if (!/^\S+@\S+\.\S+$/.test(values.email)) errors.email = "Enter a valid email address.";
  if (values.password.length < MIN_PASSWORD) errors.password = `Password must be at least ${MIN_PASSWORD} characters.`;
  if (values.confirmPassword !== values.password) errors.confirmPassword = "Passwords don't match.";
  return errors;
}

export default function Register() {
  const navigate = useNavigate();
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);

  const update = (field: Field) => (e: { target: { value: string } }) =>
    setValues((v) => ({ ...v, [field]: e.target.value }));

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const next = validate(values);
    setErrors(next);
    setFormError("");
    if (Object.keys(next).length > 0) return;

    setSubmitting(true);
    const { data, error } = await supabase.auth.signUp({
      email: values.email.trim(),
      password: values.password,
      options: {
        // Read by the database trigger that creates the profile row.
        data: { username: values.username.trim() },
        // Where the confirmation email link lands (if email confirmation is on).
        emailRedirectTo: `${window.location.origin}/onboarding`,
      },
    });
    setSubmitting(false);

    if (error) {
      setFormError(error.code === "user_already_exists" ? "An account with this email already exists." : error.message);
      return;
    }
    // With email confirmation on, Supabase hides whether the email is taken by returning a user with no identities.
    if (data.user && data.user.identities?.length === 0) {
      setFormError("An account with this email already exists.");
      return;
    }
    if (!data.session) {
      // Email confirmation is on: the link in the email signs them in and opens onboarding.
      setAwaitingConfirmation(true);
      return;
    }
    navigate("/onboarding");
  }

  if (awaitingConfirmation) {
    return (
      <AuthLayout
        title="Check your email"
        subtitle={`We sent a confirmation link to ${values.email.trim()}.`}
        footer={<>Already confirmed? <Link to="/signin" className="link">Sign in</Link></>}
      >
        <p className="form-notice">
          <MailCheck size={18} /> Open the link to confirm your account. It will bring you straight to setting up your
          profile.
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Start logging what you watch and get picks that fit."
      footer={<>Already have an account? <Link to="/signin" className="link">Sign in</Link></>}
    >
      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <FormField
          label="Username"
          name="username"
          autoComplete="username"
          value={values.username}
          onChange={update("username")}
          error={errors.username}
        />
        <FormField
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          value={values.email}
          onChange={update("email")}
          error={errors.email}
        />
        <FormField
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          value={values.password}
          onChange={update("password")}
          error={errors.password}
        />
        <FormField
          label="Confirm password"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          value={values.confirmPassword}
          onChange={update("confirmPassword")}
          error={errors.confirmPassword}
        />
        {formError && <p className="form-error" role="alert">{formError}</p>}
        <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={submitting}>
          <UserPlus size={18} /> {submitting ? "Creating account…" : "Create account"}
        </button>
      </form>
    </AuthLayout>
  );
}
