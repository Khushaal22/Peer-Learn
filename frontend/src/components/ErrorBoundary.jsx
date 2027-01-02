import { Component } from "react";

// If any screen throws while drawing, show a way out instead of a blank page.
export default class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error(error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="au">
        <div className="au-wait" role="alert">
          <p>Something went wrong on this screen. Your saved work is safe.</p>
          <button className="au-submit au-submit-inline" type="button" onClick={() => window.location.reload()}>
            Reload
          </button>
          <p className="au-help"><a href="#home" onClick={() => this.setState({ failed: false })}>Back to the room</a></p>
        </div>
      </main>
    );
  }
}
