import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { UserPlus } from "lucide-react";
import AuthLayout from "../components/AuthLayout";
import FormField from "../components/FormField";
import { startNewAccount } from "../mock/profile";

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
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const navigate = useNavigate();

  const update = (field: Field) => (e: { target: { value: string } }) =>
    setValues((v) => ({ ...v, [field]: e.target.value }));

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const next = validate(values);
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    // TODO: call the backend registration endpoint once it exists, and only
    // continue on success. For now any valid form counts as a new account.
    startNewAccount();
    navigate("/onboarding");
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
        <button type="submit" className="btn btn-primary btn-lg btn-block">
          <UserPlus size={18} /> Create account
        </button>
      </form>
    </AuthLayout>
  );
}
